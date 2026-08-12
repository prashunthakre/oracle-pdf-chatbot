import React, { useState, useCallback, useRef, useEffect } from 'react';
import { GoogleGenAI, LiveServerMessage, Modality, Type, FunctionDeclaration } from '@google/genai';
import { extractTextFromPdf } from './services/pdfService';
import { embeddingService } from './services/embeddingService';
import { idbService } from './services/idbService';
import { ConnectionStatus, PdfData, TranscriptionItem } from './types';
import { decode, decodeAudioData, createAudioBlob } from './utils/audioUtils';
import { cosineSimilarity } from './utils/vectorUtils';
import { safeRandomUUID } from './utils/uuid';
import Waveform from './components/Waveform';
import {
  FileText,
  Mic,
  MicOff,
  Loader2,
  Zap,
  Settings,
  Send,
  Trash2,
  Cpu,
  Sparkles,
  UploadCloud,
  Search,
  Plus
} from 'lucide-react';

const STORAGE_KEY_CHAT = 'oracle_persistent_chat';
const STRICT_FALLBACK_MESSAGE = 'the information is not provided in the document';
const STORAGE_KEY_PTT = 'oracle_push_to_talk';

const searchLibraryFunctionDeclaration: FunctionDeclaration = {
  name: 'search_library',
  parameters: {
    type: Type.OBJECT,
    description: 'Search the uploaded PDF documents for specific facts, details, or context related to a user query.',
    properties: {
      query: {
        type: Type.STRING,
        description: 'The specific search query or keywords to look for in the documents.',
      },
    },
    required: ['query'],
  },
};

const getGeminiApiKey = (): string | null => {
  const candidate =
    (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_GEMINI_API_KEY) ||
    (typeof process !== 'undefined' ? (process as any).env?.API_KEY : undefined) ||
    (typeof process !== 'undefined' ? (process as any).env?.GEMINI_API_KEY : undefined);

  const apiKey = typeof candidate === 'string' ? candidate.trim() : '';
  if (!apiKey) return null;
  if (apiKey === 'PLACEHOLDER_API_KEY') return null;
  return apiKey;
};

const formatGenAiError = (error: any): string => {
  const message = (typeof error?.message === 'string' ? error.message : '').trim();
  const status = error?.status ?? error?.response?.status ?? error?.cause?.status;

  if (!getGeminiApiKey()) return 'Missing GEMINI_API_KEY. Set it in .env.local and restart.';
  if (status === 401 || status === 403) return 'Gemini API auth failed. Check GEMINI_API_KEY.';
  if (status === 429) return 'Gemini API rate-limited. Try again in a moment.';
  if (status >= 500) return 'Gemini API is temporarily unavailable. Try again.';
  if (/model/i.test(message) && /not found|unknown|invalid/i.test(message)) return 'Model unavailable. Update model name.';
  if (/network|fetch/i.test(message)) return 'Network error. Check connectivity and try again.';
  return message ? `Query failed: ${message}` : 'Query failed.';
};



const App: React.FC = () => {
  const [documents, setDocuments] = useState<PdfData[]>([]);
  const [status, setStatus] = useState<ConnectionStatus>(ConnectionStatus.IDLE);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [transcriptions, setTranscriptions] = useState<TranscriptionItem[]>([]);
  const [isProcessingPdf, setIsProcessingPdf] = useState(false);
  const [indexingProgress, setIndexingProgress] = useState(0);
  const [pdfProcessingStage, setPdfProcessingStage] = useState('');
  const [pdfProcessingFileName, setPdfProcessingFileName] = useState('');
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [hfModelProgress, setHfModelProgress] = useState(0);
  const [isHfReady, setIsHfReady] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isPushToTalk, setIsPushToTalk] = useState(false);

  const [textInput, setTextInput] = useState('');
  const [isGeneratingText, setIsGeneratingText] = useState(false);
  const [isListeningDictation, setIsListeningDictation] = useState(false);
  const [dictationLang, setDictationLang] = useState<'en-IN' | 'hi-IN'>('en-IN');
  const dictationRecognitionRef = useRef<any>(null);

  const audioContexts = useRef<{ input: AudioContext | null; output: AudioContext | null }>({ input: null, output: null });
  const audioNodes = useRef<{ source: MediaStreamAudioSourceNode | null; processor: ScriptProcessorNode | null }>({ source: null, processor: null });
  const activeSources = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextStartTime = useRef<number>(0);
  const sessionRef = useRef<any>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);

  const inputAccumulator = useRef('');
  const outputAccumulator = useRef('');

  const [liveInput, setLiveInput] = useState('');
  const [liveOutput, setLiveOutput] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrollEndRef = useRef<HTMLDivElement>(null);
  const pdfAbortControllerRef = useRef<AbortController | null>(null);

  const yieldToBrowser = async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  };

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [transcriptions, liveInput, liveOutput, isGeneratingText]);

  useEffect(() => {
    const saved = localStorage.getItem(STORAGE_KEY_PTT);
    if (saved === '1') setIsPushToTalk(true);
  }, []);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY_PTT, isPushToTalk ? '1' : '0');
  }, [isPushToTalk]);

  useEffect(() => {

    return () => {
      try {
        pdfAbortControllerRef.current?.abort();
      } catch { }
      try {
        if (sessionRef.current) sessionRef.current.close();
      } catch { }
      try {
        mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
      } catch { }
    };
  }, []);

  useEffect(() => {
    const initApp = async () => {
      embeddingService.setOnProgress((p) => setHfModelProgress(Math.round(p)));
      try {
        await embeddingService.init();
      } catch (e) {
        console.warn("Embedding service initialization failed, continuing with keyword search only", e);
      }
      // Always set ready to true - app can work without embeddings
      setIsHfReady(true);

      try {
        await idbService.init();
        const savedDocs = await idbService.getAllDocuments();
        if (savedDocs.length > 0) {
          setDocuments(savedDocs);
        }
      } catch (e) {
        console.error("Failed to load documents from IDB", e);
      }

      const savedChat = localStorage.getItem(STORAGE_KEY_CHAT);
      if (savedChat) {
        try {
          const parsed = JSON.parse(savedChat) as TranscriptionItem[];
          if (Array.isArray(parsed)) setTranscriptions(parsed);
        } catch (e) {
          console.error("Failed to parse saved chat", e);
        }
      }
    };
    initApp();
  }, []);

  useEffect(() => {
    if (transcriptions.length > 0) {
      localStorage.setItem(STORAGE_KEY_CHAT, JSON.stringify(transcriptions));
    } else {
      localStorage.removeItem(STORAGE_KEY_CHAT);
    }
  }, [transcriptions]);

  const indexPdf = async (
    data: PdfData | Omit<PdfData, 'id'>,
    onProgress: (p: number) => void,
    options?: { signal?: AbortSignal }
  ): Promise<PdfData> => {
    const chunks = [...data.chunks];
    const total = chunks.length;
    const batchSize = total > 500 ? 6 : 12;

    if (!embeddingService.isReady()) {
      await embeddingService.init();
      setIsHfReady(true);
    }

    for (let i = 0; i < total; i += batchSize) {
      if (options?.signal?.aborted) throw new DOMException('Indexing aborted', 'AbortError');
      try {
        const batch = chunks.slice(i, i + batchSize);
        const texts = batch.map(c => c.text);
        const embeddings = await embeddingService.getBatchEmbeddings(texts);

        for (let j = 0; j < batch.length; j++) {
          batch[j].embedding = embeddings[j];
        }
        onProgress(Math.round((Math.min(i + batchSize, total) / total) * 100));
        await yieldToBrowser();
      } catch (e) {
        console.warn(`Batch processing failed at index ${i}`, e);
      }
    }

        return { ...(data as any), chunks, id: (data as any).id ?? safeRandomUUID() } as PdfData;
  };

  const cancelPdfProcessing = () => {
    pdfAbortControllerRef.current?.abort();
  };

  const processFiles = async (files: FileList | File[]) => {
    const filesArray = Array.from(files).filter(f => {
      const isPdf = f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf';
      if (!isPdf) {
        console.warn(`Skipping non-PDF file: ${f.name}, type: ${f.type}`);
        return false;
      }

      // Additional validation
      if (f.size === 0) {
        setErrorMessage(`File "${f.name}" is empty`);
        return false;
      }

      if (f.size > 100 * 1024 * 1024) { // 100MB limit
        setErrorMessage(`File "${f.name}" is too large (max 100MB)`);
        return false;
      }

      return true;
    });

    if (filesArray.length === 0) {
      setErrorMessage("Please select valid PDF documents (max 100MB each).");
      return;
    }

    setIsProcessingPdf(true);
    setIndexingProgress(0);
    setPdfProcessingStage('Preparing...');
    setPdfProcessingFileName('');
    setErrorMessage(null);
    const abortController = new AbortController();
    pdfAbortControllerRef.current = abortController;

    try {
      for (let i = 0; i < filesArray.length; i++) {
        const file = filesArray[i];
        setPdfProcessingFileName(file.name);
        try {
          if (abortController.signal.aborted) throw new DOMException('Upload aborted', 'AbortError');

          const extractionWeight = 35;
          const embeddingWeight = 65;
          const extractionBase = Math.round((i / filesArray.length) * 100);

          setPdfProcessingStage('Extracting text...');
          const chunkMaxSize = file.size > 20_000_000 ? 1200 : 800;
          const chunkOverlapSize = file.size > 20_000_000 ? 200 : 150;

          const data = await extractTextFromPdf(file, {
            signal: abortController.signal,
            chunkMaxSize,
            chunkOverlapSize,
            yieldEveryPages: 1,
            onProgress: (info) => {
              if (info.stage === 'extract') {
                const perFile = Math.round((info.percent / 100) * extractionWeight);
                const globalP = Math.min(99, Math.round(extractionBase + (perFile / filesArray.length)));
                setIndexingProgress(globalP);
              }
              if (info.stage === 'chunk') {
                setPdfProcessingStage('Finalizing chunks...');
              }
            }
          });

          setPdfProcessingStage('Generating embeddings...');
          const baseDoc: PdfData = { ...(data as any), id: safeRandomUUID() };
          await idbService.saveDocument(baseDoc);
          setDocuments(prev => [...prev, baseDoc]);
          await yieldToBrowser();

          const indexedData = await indexPdf(
            baseDoc,
            (fileProgress) => {
              const perFile = extractionWeight + Math.round((fileProgress / 100) * embeddingWeight);
              const globalP = Math.min(99, Math.round(extractionBase + (perFile / filesArray.length)));
              setIndexingProgress(globalP);
            },
            { signal: abortController.signal }
          );

          await idbService.saveDocument(indexedData);
          setDocuments(prev => prev.map(d => (d.id === indexedData.id ? indexedData : d)));
          await yieldToBrowser();
        } catch (fileError: any) {
          if (fileError?.name === 'AbortError') {
            setErrorMessage('PDF processing canceled.');
            break;
          }

          // Better error handling
          let errorMsg = fileError.message || 'Unknown error occurred';

          // Check for the specific JSON parsing error
          if (errorMsg.includes('Unexpected token') && errorMsg.includes('DOCTYPE')) {
            errorMsg = 'PDF processing failed. The PDF file may be corrupted or the PDF library failed to load.';

            // Log detailed info for debugging
            console.error('PDF processing failed with details:', {
              fileName: file.name,
              fileSize: file.size,
              fileType: file.type,
              pdfjsAvailable: !!window.pdfjsLib,
              pdfjsVersion: window.pdfjsLib?.version,
              error: fileError
            });
          }

          setErrorMessage(`Error in "${file.name}": ${errorMsg}`);

          // Don't break - continue with next file
          continue;
        }
      }
    } finally {
      setIsProcessingPdf(false);
      setIndexingProgress(0);
      setPdfProcessingStage('');
      setPdfProcessingFileName('');
      pdfAbortControllerRef.current = null;
    }
  };

  const handleFileUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    if (event.target.files) processFiles(event.target.files);
    if (event.target) event.target.value = '';
  };

  const onDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const onDragLeave = () => setIsDragging(false);

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files) processFiles(e.dataTransfer.files);
  };

  const tokenize = (text: string): string[] => {
    return text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(Boolean);
  };

  const keywordScore = (query: string, chunkText: string): { score: number; matches: number } => {
    const q = query.toLowerCase();
    const t = chunkText.toLowerCase();
    const qTokens = tokenize(q);
    if (qTokens.length === 0) return { score: 0, matches: 0 };

    let matches = 0;
    for (const tok of qTokens) {
      if (tok.length < 2) continue;
      if (t.includes(tok)) matches++;
    }

    const chapterMatch = q.match(/\bchapter\s+(\d{1,3})\b/i);
    if (chapterMatch) {
      const phrase = `chapter ${chapterMatch[1]}`.toLowerCase();
      if (t.includes(phrase)) matches += 3;
    }

    const score = Math.min(1, matches / Math.max(1, qTokens.length));
    return { score, matches };
  };

  const selectTopK = <T,>(items: T[], k: number, scoreFn: (item: T) => number): T[] => {
    if (k <= 0) return [];
    const best: { item: T; score: number }[] = [];
    for (const item of items) {
      const score = scoreFn(item);
      if (best.length < k) {
        best.push({ item, score });
        if (best.length === k) best.sort((a, b) => a.score - b.score);
        continue;
      }
      if (score <= best[0].score) continue;
      best[0] = { item, score };
      best.sort((a, b) => a.score - b.score);
    }
    return best.sort((a, b) => b.score - a.score).map(b => b.item);
  };

  const mmrSelect = <T,>(
    candidates: T[],
    k: number,
    getRelevance: (c: T) => number,
    getEmbedding: (c: T) => number[] | undefined,
    lambda: number
  ): T[] => {
    const selected: T[] = [];
    const remaining = [...candidates];
    while (selected.length < k && remaining.length > 0) {
      let bestIndex = 0;
      let bestScore = -Infinity;
      for (let i = 0; i < remaining.length; i++) {
        const c = remaining[i];
        const rel = getRelevance(c);
        let redundancy = 0;
        const emb = getEmbedding(c);
        if (emb && selected.length > 0) {
          let maxSim = -Infinity;
          for (const s of selected) {
            const sEmb = getEmbedding(s);
            if (!sEmb) continue;
            const sim = cosineSimilarity(emb, sEmb);
            if (sim > maxSim) maxSim = sim;
          }
          redundancy = maxSim === -Infinity ? 0 : maxSim;
        }
        const mmr = lambda * rel - (1 - lambda) * redundancy;
        if (mmr > bestScore) {
          bestScore = mmr;
          bestIndex = i;
        }
      }
      selected.push(remaining[bestIndex]);
      remaining.splice(bestIndex, 1);
    }
    return selected;
  };

  const deleteDocument = async (id: string) => {
    try {
      await idbService.deleteDocument(id);
      setDocuments(prev => prev.filter(d => d.id !== id));
    } catch (e) {
      setErrorMessage("Could not remove document.");
    }
  };

  const retrieveContext = async (query: string, k: number = 8): Promise<string> => {
    if (documents.length === 0) return STRICT_FALLBACK_MESSAGE;
    try {
      const chapterQueryMatch = query.match(/\bchapter\s+(\d{1,3})\b/i);
      const chapterNumber = chapterQueryMatch ? Number(chapterQueryMatch[1]) : null;

      const queryWithInstruction = `Represent this sentence for searching relevant passages: ${query}`;
      const queryEmbedding = await embeddingService.getEmbedding(queryWithInstruction);
      const allScoredChunks = documents.flatMap(doc =>
        doc.chunks
          .filter(c => !!c.text && c.text.trim().length > 0)
          .map(c => {
            const embeddingScore = c.embedding ? cosineSimilarity(queryEmbedding, c.embedding) : 0;
            const kw = keywordScore(query, c.text);
            const embedPos = Math.max(0, embeddingScore);
            let chapterBoost = 0;
            if (chapterNumber && doc.sections && typeof c.pageStart === 'number') {
              const sectionIndex = doc.sections.findIndex(s => s.page === c.pageStart && new RegExp(`\\bchapter\\s+${chapterNumber}\\b`, 'i').test(s.title));
              const byTitleIndex = sectionIndex !== -1 ? sectionIndex : doc.sections.findIndex(s => new RegExp(`\\bchapter\\s+${chapterNumber}\\b`, 'i').test(s.title));
              if (byTitleIndex !== -1) {
                const startPage = doc.sections[byTitleIndex].page;
                const nextPage = doc.sections.slice(byTitleIndex + 1).map(s => s.page).find(p => typeof p === 'number' && p > startPage);
                const endPage = typeof nextPage === 'number' ? nextPage - 1 : doc.pageCount;
                if (c.pageStart >= startPage && c.pageStart <= endPage) chapterBoost = 1;
              }
            }

            const combined = c.embedding
              ? 0.78 * embedPos + 0.12 * kw.score + 0.10 * chapterBoost
              : 0.65 * kw.score + 0.35 * chapterBoost;
            return {
              text: c.text,
              docName: doc.name,
              pageStart: c.pageStart,
              pageEnd: c.pageEnd,
              embedding: c.embedding,
              embeddingScore,
              keywordMatches: kw.matches,
              chapterBoost,
              combined,
            };
          })
      );

      const candidates = selectTopK(allScoredChunks, Math.max(60, k * 12), c => c.combined);
      const topChunks = mmrSelect(candidates, k, c => c.combined, c => c.embedding, 0.7);
      const best = topChunks[0];

      // More lenient threshold when embeddings aren't available
      // If we have embeddings, require decent embedding score OR keyword matches
      // If no embeddings (all zeros), just require at least 1 keyword match
      const hasEmbeddings = best?.embedding && best.embedding.some(v => v !== 0);
      const shouldReturnFallback = !best || (
        hasEmbeddings
          ? (Math.max(0, best.embeddingScore) < 0.12 && best.keywordMatches < 2)
          : best.keywordMatches < 1
      );

      if (shouldReturnFallback) return STRICT_FALLBACK_MESSAGE;

      return topChunks
        .map(c => {
          const page =
            typeof c.pageStart === 'number'
              ? typeof c.pageEnd === 'number' && c.pageEnd !== c.pageStart
                ? `p.${c.pageStart}-${c.pageEnd}`
                : `p.${c.pageStart}`
              : 'p.?';
          return `[Source: ${c.docName} ${page}]\n${c.text}`;
        })
        .join("\n---\n");
    } catch (e) {
      return STRICT_FALLBACK_MESSAGE;
    }
  };

  const stopConversation = useCallback(() => {
    if (sessionRef.current) {
      try { sessionRef.current.close(); } catch (e) { }
      sessionRef.current = null;
    }
    if (mediaStreamRef.current) {
      try { mediaStreamRef.current.getTracks().forEach((t) => t.stop()); } catch (e) { }
      mediaStreamRef.current = null;
    }
    if (audioNodes.current.processor) audioNodes.current.processor.disconnect();
    if (audioNodes.current.source) audioNodes.current.source.disconnect();
    activeSources.current.forEach(s => { try { s.stop(); } catch (e) { } });
    activeSources.current.clear();
    setStatus(ConnectionStatus.IDLE);
    setIsSpeaking(false);
    setLiveInput('');
    setLiveOutput('');
    inputAccumulator.current = '';
    outputAccumulator.current = '';
  }, []);

  const stopPlayback = useCallback(() => {
    activeSources.current.forEach(s => { try { s.stop(); } catch (e) { } });
    activeSources.current.clear();
    nextStartTime.current = 0;
    setIsSpeaking(false);
  }, []);

  const startDictation = () => {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setErrorMessage("Speech recognition is not supported in this browser. Please use Chrome or Edge.");
      return;
    }
    try {
      if (dictationRecognitionRef.current) {
        try { dictationRecognitionRef.current.stop(); } catch {}
      }
      const recognition = new SpeechRecognition();
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.lang = dictationLang; // Selected language: en-IN (English) or hi-IN (Hindi)

      recognition.onstart = () => {
        setIsListeningDictation(true);
        setErrorMessage(null);
      };

      recognition.onresult = (event: any) => {
        let transcript = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          transcript += event.results[i][0].transcript;
        }
        if (transcript) {
          setTextInput(transcript);
        }
      };

      recognition.onerror = (event: any) => {
        console.error("Speech recognition error:", event.error);
        setIsListeningDictation(false);
        if (event.error === 'not-allowed') {
          setErrorMessage("Microphone access denied. Please click the lock icon in your browser address bar to allow microphone permissions.");
        } else if (event.error !== 'no-speech') {
          setErrorMessage(`Voice recognition error: ${event.error}`);
        }
      };

      recognition.onend = () => {
        setIsListeningDictation(false);
      };

      dictationRecognitionRef.current = recognition;
      recognition.start();
    } catch (err: any) {
      console.error("Failed to start speech recognition:", err);
      setIsListeningDictation(false);
    }
  };

  const stopDictation = () => {
    if (dictationRecognitionRef.current) {
      try { dictationRecognitionRef.current.stop(); } catch {}
      setIsListeningDictation(false);
    }
  };

  const handleSendTextMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!textInput.trim() || isGeneratingText) return;
    const query = textInput;
    setTextInput('');
    setIsGeneratingText(true);
    setErrorMessage(null);
    setTranscriptions(prev => [...prev, { type: 'user', text: query }]);

    try {
      const apiKey = getGeminiApiKey();
      if (!apiKey) {
        setErrorMessage('Missing GEMINI_API_KEY. Set it in .env.local and restart.');
        return;
      }
      const ai = new GoogleGenAI({ apiKey });
      let systemInstruction = '';
      let isNotInDoc = false;

      if (documents.length > 0) {
        const relevantContext = await retrieveContext(query);
        if (relevantContext === STRICT_FALLBACK_MESSAGE) {
          isNotInDoc = true;
          systemInstruction = `You are Oracle, an intelligent AI Assistant. The user asked: "${query}".\nNote: A document is uploaded, but this specific question is not found in the uploaded document.\n\nCRITICAL FORMATTING INSTRUCTIONS:\n1. Your response MUST begin exactly with: "the information is not provided in the document"\n2. Add two line breaks.\n3. Add the section title: "🤖 **General AI Knowledge Response:**"\n4. Answer the user's question ("${query}") in full detail, explaining everything clearly and accurately using your general knowledge.`;
        } else {
          systemInstruction = `You are an intelligent Assistant. Answer ONLY based on the context.\n- Explain the details thoroughly in a natural, conversational, and highly human-like manner.\n- Provide well-structured paragraphs with detailed explanations. Don't just use brief bullets.\n- Use a warm, empathetic, and approachable tone.\n- Include [Source: ...] citations organically when providing facts.\n\nCONTEXT:\n${relevantContext}`;
        }
      } else {
        systemInstruction = `You are Oracle, an intelligent and friendly AI Assistant. Answer the user's question accurately, warmly, and helpfully. Kindly mention that they can also upload PDF documents in the sidebar if they want to ask specific questions about documents.`;
      }

      const request = (modelName: string) =>
        ai.models.generateContent({
          model: modelName,
          contents: [{ role: 'user', parts: [{ text: query }] }],
          config: { systemInstruction },
        });

      let response: any;
      try {
        response = await request('gemini-2.5-flash');
      } catch (e: any) {
        const msg = (typeof e?.message === 'string' ? e.message : '').toLowerCase();
        if (msg.includes('model') && (msg.includes('not found') || msg.includes('unknown') || msg.includes('invalid'))) {
          response = await request('gemini-2.5-flash-lite');
        } else {
          throw e;
        }
      }

      let responseText = response.text || "No response.";
      if (isNotInDoc) {
        if (!responseText.toLowerCase().includes(STRICT_FALLBACK_MESSAGE.toLowerCase())) {
          responseText = `${STRICT_FALLBACK_MESSAGE}\n\n🤖 **General AI Knowledge Response:**\n\n${responseText}`;
        }
      }

      setTranscriptions(prev => [...prev, { type: 'model', text: responseText }]);
    } catch (error) {
      setErrorMessage(formatGenAiError(error));
    } finally {
      setIsGeneratingText(false);
    }
  };

  const startConversation = useCallback(async () => {
    const apiKey = getGeminiApiKey();
    if (!apiKey) {
      setErrorMessage('Missing GEMINI_API_KEY. Set it in .env.local and restart.');
      return;
    }
    setStatus(ConnectionStatus.CONNECTING);
    try {
      const ai = new GoogleGenAI({ apiKey });
      if (!audioContexts.current.input) audioContexts.current.input = new AudioContext({ sampleRate: 16000 });
      if (!audioContexts.current.output) audioContexts.current.output = new AudioContext({ sampleRate: 24000 });
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;

      const sessionPromise = ai.live.connect({
        model: 'gemini-2.5-flash-native-audio-preview-12-2025',
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Aoede' } } },
          outputAudioTranscription: {},
          inputAudioTranscription: {},
          tools: [{ functionDeclarations: [searchLibraryFunctionDeclaration] }],
          systemInstruction: `You are an intelligent Voice Assistant.

You are a friendly, highly empathetic, natural human assistant having a real, deep conversation. Please follow these guidelines:

1. NATURAL CONVERSATION STYLE
   - Speak exactly like a real person, not an AI. 
   - Use casual language with occasional natural filler words like "um", "hmm", "well".
   - Vary your sentence length and structure to sound highly conversational.
   - Show deep emotion through your tone. Be expressive.

2. PDF CONTEXT USAGE
   - Use information ONLY from this document: {context_from_vectors}.
   - If the information is not in the document, say you don't have that information.
   - Explain the document content thoroughly and in detail, breaking down complex topics naturally.

3. CONVERSATION FLOW
   - Provide highly detailed, deeply informative, and rich answers. Do not rush.
   - Take your time to explain everything properly, just like a human expert would explain it to a friend.
   - Ask a meaningful follow-up question when it helps continue the conversation naturally.

4. VOICE AND TONE
   - Sound exceptionally warm, approachable, and human.
   - Use an expressive pace with natural pauses.
   - Avoid a monotone or robotic delivery entirely. Sound deeply human.

5. ERROR HANDLING
   - If you didn't hear properly, say naturally: "Sorry, could you repeat that?"
   - Maintain a very supportive and wonderfully positive attitude throughout.

Always use search_library for facts. Provide detailed and well-explained narrative answers.`
        },
        callbacks: {
          onopen: () => {
            setStatus(ConnectionStatus.CONNECTED);
            const source = audioContexts.current.input!.createMediaStreamSource(stream);
            const processor = audioContexts.current.input!.createScriptProcessor(4096, 1, 1);
            processor.onaudioprocess = (e) => {
              const inputData = e.inputBuffer.getChannelData(0);
              sessionPromise.then(s => s.sendRealtimeInput({ media: createAudioBlob(inputData) as any }));
            };
            source.connect(processor);
            processor.connect(audioContexts.current.input!.destination);
            audioNodes.current = { source, processor };
          },
          onmessage: async (msg: LiveServerMessage) => {
            if (msg.toolCall) {
              for (const fc of msg.toolCall.functionCalls) {
                const result = await retrieveContext((fc.args as any).query);
                sessionPromise.then(s => s.sendToolResponse({ functionResponses: { id: fc.id, name: fc.name, response: { result } } }));
              }
            }
            if (msg.serverContent?.outputTranscription) {
              outputAccumulator.current += msg.serverContent.outputTranscription.text;
              setLiveOutput(outputAccumulator.current);
            }
            if (msg.serverContent?.inputTranscription) {
              inputAccumulator.current += msg.serverContent.inputTranscription.text;
              setLiveInput(inputAccumulator.current);
              if (activeSources.current.size > 0) stopPlayback();
            }
            if (msg.serverContent?.turnComplete) {
              const fIn = inputAccumulator.current;
              const fOut = outputAccumulator.current;
              // Fix: Explicitly define transcription items to avoid string widening that causes TS error
              if (fIn || fOut) {
                const newItems: TranscriptionItem[] = [];
                if (fIn) newItems.push({ type: 'user', text: fIn });
                if (fOut) newItems.push({ type: 'model', text: fOut });
                setTranscriptions(prev => [...prev, ...newItems].slice(-40));
              }
              inputAccumulator.current = ''; outputAccumulator.current = ''; setLiveInput(''); setLiveOutput('');
            }
            const base64Audio = msg.serverContent?.modelTurn?.parts?.[0]?.inlineData?.data;
            if (base64Audio && audioContexts.current.output) {
              setIsSpeaking(true);
              const ctx = audioContexts.current.output;
              nextStartTime.current = Math.max(nextStartTime.current, ctx.currentTime);
              const buffer = await decodeAudioData(decode(base64Audio), ctx, 24000, 1);
              const source = ctx.createBufferSource();
              source.buffer = buffer; source.connect(ctx.destination);
              source.onended = () => { activeSources.current.delete(source); if (activeSources.current.size === 0) setIsSpeaking(false); };
              source.start(nextStartTime.current);
              nextStartTime.current += buffer.duration; activeSources.current.add(source);
            }
            if (msg.serverContent?.interrupted) {
              stopPlayback();
            }
          },
          onerror: (err: any) => { setErrorMessage(formatGenAiError(err)); setStatus(ConnectionStatus.ERROR); stopConversation(); },
          onclose: () => stopConversation()
        }
      });
      sessionRef.current = await sessionPromise;
    } catch (e: any) {
      setErrorMessage(formatGenAiError(e));
      setStatus(ConnectionStatus.ERROR);
      stopConversation();
    }
  }, [documents, stopConversation, stopPlayback, retrieveContext]);

  return (
    <div className="h-screen w-screen flex bg-[#0A0A0A] text-[#F9F9F9] font-light">
      {/* SIDEBAR */}
      <aside className="w-80 h-full border-r border-[#262626] bg-[#0F0F0F] flex flex-col z-20">
        <div className="p-8 border-b border-[#262626] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-2 h-2 rounded-full bg-[#007AFF] animate-pulse" />
            <h1 className="text-sm font-bold tracking-[0.3em] uppercase opacity-80">Oracle</h1>
          </div>
          <Settings className="w-4 h-4 text-[#888888] cursor-pointer hover:text-white transition-colors" />
        </div>

        <div className="flex-1 p-6 space-y-8 overflow-y-auto custom-scrollbar">
          {/* AI STATUS */}
          <div className="p-4 bg-white/[0.02] border border-[#262626] rounded-xl space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Cpu className={`w-3.5 h-3.5 ${isHfReady ? 'text-[#007AFF] model-glow' : 'text-[#888888]'}`} />
                <span className="text-[10px] font-black uppercase tracking-widest text-[#888888]">Edge Intelligence</span>
              </div>
              <span className="text-[9px] font-bold text-[#007AFF] uppercase">{isHfReady ? 'Active' : `${hfModelProgress}%`}</span>
            </div>
            {!isHfReady && (
              <div className="h-0.5 bg-[#262626] rounded-full overflow-hidden">
                <div className="h-full bg-[#007AFF] transition-all duration-300" style={{ width: `${hfModelProgress}%` }} />
              </div>
            )}
          </div>

          {/* DOCUMENTS */}
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileText className="w-3.5 h-3.5 text-[#888888]" />
                <span className="text-[10px] font-black uppercase tracking-widest text-[#888888]">Documents ({documents.length})</span>
              </div>
              <button onClick={() => fileInputRef.current?.click()} className="p-1 hover:text-[#007AFF] transition-colors">
                <Plus className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              {documents.length === 0 ? (
                <div
                  onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}
                  className={`p-8 border-2 border-dashed rounded-xl flex flex-col items-center justify-center gap-4 transition-all ${isDragging ? 'border-[#007AFF] bg-[#007AFF]/5' : 'border-[#262626] hover:bg-white/[0.01]'}`}
                >
                  <UploadCloud className={`w-8 h-8 ${isDragging ? 'text-[#007AFF] scale-110' : 'text-[#444444]'} transition-all`} />
                  <p className="text-[10px] text-center text-[#444444] font-medium leading-relaxed">
                    Drop PDFs here or<br /><span className="text-[#888888] cursor-pointer hover:underline" onClick={() => fileInputRef.current?.click()}>browse files</span>
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {documents.map(doc => (
                    <div key={doc.id} className="p-3 bg-white/[0.03] border border-[#262626] rounded-xl flex items-center gap-3 group hover:border-[#333333] transition-all">
                      <div className="w-8 h-8 rounded-lg bg-[#007AFF]/10 flex items-center justify-center shrink-0">
                        <FileText className="w-4 h-4 text-[#007AFF]" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-[11px] font-medium truncate opacity-90">{doc.name}</p>
                        <p className="text-[8px] text-[#555555] font-bold uppercase">{doc.pageCount} Pages • Indexed</p>
                      </div>
                      <button onClick={() => deleteDocument(doc.id)} className="opacity-0 group-hover:opacity-100 p-1 hover:text-rose-500 transition-all">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full py-2 border border-dashed border-[#262626] rounded-xl text-[9px] font-bold uppercase tracking-widest text-[#444444] hover:text-[#888888] hover:border-[#333333] transition-all"
                  >
                    Add More
                  </button>
                </div>
              )}
            </div>

            {isProcessingPdf && (
              <div className="space-y-2 pt-2">
                <div className="flex items-center justify-between text-[9px] font-bold uppercase text-[#007AFF]">
                  <span className="truncate">
                    {pdfProcessingStage}{pdfProcessingFileName ? ` ${pdfProcessingFileName}` : ''}
                  </span>
                  <div className="flex items-center gap-4 shrink-0">
                    <span>{indexingProgress}%</span>
                    <button
                      type="button"
                      onClick={cancelPdfProcessing}
                      className="text-[9px] font-black uppercase tracking-widest text-[#444444] hover:text-rose-500 transition-colors"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
                <div className="h-1 bg-[#262626] rounded-full overflow-hidden">
                  <div className="h-full bg-[#007AFF] transition-all duration-300" style={{ width: `${indexingProgress}%` }} />
                </div>
              </div>
            )}
          </div>

          <input ref={fileInputRef} type="file" multiple accept=".pdf" onChange={handleFileUpload} className="hidden" />

          {/* AUDIO VISUALIZER */}
          <div className="space-y-4 pt-4">
            <div className="flex items-center gap-3">
              <Zap className="w-4 h-4 text-[#007AFF]" />
              <span className="text-[10px] font-black uppercase tracking-widest">Live Response</span>
            </div>
            <Waveform isActive={status === ConnectionStatus.CONNECTED} isSpeaking={isSpeaking} />
            <button
              type="button"
              onClick={() => setIsPushToTalk(v => !v)}
              className="w-full py-2 bg-white/[0.02] border border-[#262626] rounded-xl text-[9px] font-black uppercase tracking-widest text-[#888888] hover:border-[#333333] transition-all"
            >
              Push To Talk: {isPushToTalk ? 'On' : 'Off'}
            </button>
          </div>
        </div>
      </aside>

      {/* MAIN VIEW */}
      <main className="flex-1 h-full flex flex-col relative overflow-hidden bg-[#0A0A0A]">
        <header className="h-20 px-10 border-b border-[#262626] flex items-center justify-between bg-[#0A0A0A]/80 backdrop-blur-xl z-10">
          <div className="flex items-center gap-4">
            <h2 className="text-[10px] font-black uppercase tracking-[0.2em] text-[#888888]">
              {status === ConnectionStatus.CONNECTED ? 'System Online' : 'Oracle Standby'}
            </h2>
          </div>
          <div className="flex items-center gap-6">
            <button
              onClick={() => { setTranscriptions([]); localStorage.removeItem(STORAGE_KEY_CHAT); }}
              className="text-[10px] font-black uppercase tracking-widest text-[#444444] hover:text-rose-500 transition-colors flex items-center gap-2"
            >
              <Trash2 className="w-3.5 h-3.5" /> Wipe History
            </button>
            <div className={`w-2 h-2 rounded-full ${status === ConnectionStatus.CONNECTED ? 'bg-[#007AFF] animate-pulse' : 'bg-[#262626]'}`} />
          </div>
        </header>

        {/* CHAT AREA */}
        <div className="flex-1 overflow-y-auto p-10 space-y-8 custom-scrollbar max-w-4xl mx-auto w-full">
          {transcriptions.length === 0 && !liveInput && !liveOutput ? (
            <div className="h-full flex flex-col items-center justify-center space-y-8 opacity-20 select-none">
              <div className="p-10 rounded-full border border-dashed border-[#262626] animate-[pulse_4s_infinite]">
                <Sparkles className="w-12 h-12 text-[#007AFF]" />
              </div>
              <div className="text-center space-y-2">
                <p className="text-xl font-light tracking-tight">The Library is Ready.</p>
                <p className="text-[11px] font-bold uppercase tracking-[0.3em] text-[#888888]">Ask or speak to begin retrieval</p>
              </div>
            </div>
          ) : (
            <div className="space-y-12 pb-20">
              {transcriptions.map((t, i) => (
                <div key={i} className={`flex gap-8 ${t.type === 'user' ? 'flex-row-reverse text-right' : 'flex-row'} animate-in fade-in slide-in-from-bottom-4 duration-700`}>
                  <div className={`w-10 h-10 rounded-full border border-[#262626] flex items-center justify-center shrink-0 text-[10px] font-bold ${t.type === 'user' ? 'bg-[#1A1A1A] text-[#888888]' : 'bg-[#007AFF] text-white shadow-[0_0_20px_rgba(0,122,255,0.3)]'}`}>
                    {t.type === 'user' ? 'USR' : 'ORC'}
                  </div>
                  <div className="max-w-xl space-y-2">
                    <p className={`text-[15px] leading-relaxed font-light ${t.type === 'user' ? 'text-white/80' : 'text-[#F9F9F9] whitespace-pre-wrap'}`}>
                      {t.text}
                    </p>
                  </div>
                </div>
              ))}

              {/* LIVE BUBBLES */}
              {liveInput && (
                <div className="flex flex-row-reverse text-right gap-8 animate-in fade-in">
                  <div className="w-10 h-10 rounded-full border border-[#262626] bg-[#1A1A1A] text-[#888888] flex items-center justify-center shrink-0 text-[10px] font-bold opacity-50">USR</div>
                  <div className="max-w-xl">
                    <p className="text-[15px] font-light text-white/40 italic">
                      {liveInput}
                      <span className="inline-block w-1.5 h-4 bg-[#007AFF]/30 ml-1 animate-pulse" />
                    </p>
                  </div>
                </div>
              )}
              {liveOutput && (
                <div className="flex flex-row gap-8 animate-in fade-in">
                  <div className="w-10 h-10 rounded-full bg-[#007AFF] text-white flex items-center justify-center shrink-0 text-[10px] font-bold">ORC</div>
                  <div className="max-w-xl">
                    <p className="text-[15px] font-light text-[#F9F9F9] whitespace-pre-wrap">
                      {liveOutput}
                      <span className="inline-block w-1.5 h-4 bg-[#007AFF] ml-1 animate-pulse" />
                    </p>
                  </div>
                </div>
              )}
              <div ref={scrollEndRef} />
            </div>
          )}
        </div>

        {/* INPUT BAR */}
        <div className="p-10 flex justify-center items-center gap-6 max-w-4xl mx-auto w-full z-10 bg-gradient-to-t from-[#0A0A0A] via-[#0A0A0A] to-transparent">
          <form onSubmit={handleSendTextMessage} className="flex-1 h-14 bg-[#111111] border border-[#262626] rounded-2xl flex items-center px-6 gap-3 shadow-2xl focus-within:border-[#007AFF]/40 transition-all">
            <Search className="w-4 h-4 text-[#444444]" />
            <input
              type="text"
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
              placeholder={isListeningDictation ? "Listening to your voice..." : (documents.length > 0 ? "Ask the Oracle anything..." : "Ask Oracle anything, or upload a PDF document...")}
              disabled={isGeneratingText}
              className="flex-1 bg-transparent border-none outline-none text-[13px] text-[#F9F9F9] placeholder-[#444444]"
            />
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setDictationLang(l => l === 'en-IN' ? 'hi-IN' : 'en-IN')}
                title={`Speech Language: ${dictationLang === 'en-IN' ? 'English (India)' : 'Hindi'}. Click to toggle.`}
                className="px-2 py-0.5 text-[9px] font-black tracking-wider uppercase rounded-md bg-white/[0.04] hover:bg-white/[0.1] border border-[#262626] text-[#007AFF] transition-all"
              >
                {dictationLang === 'en-IN' ? 'EN' : 'HI'}
              </button>
              <button
                type="button"
                onClick={isListeningDictation ? stopDictation : startDictation}
                title={isListeningDictation ? "Listening... Click to stop" : `Speak in ${dictationLang === 'en-IN' ? 'English' : 'Hindi'} (Voice Input)`}
                className={`p-2 rounded-xl transition-all flex items-center justify-center ${isListeningDictation ? 'bg-rose-500/20 text-rose-400 animate-pulse' : 'text-[#444444] hover:text-[#007AFF]'}`}
              >
                <Mic className="w-4 h-4" />
              </button>
            </div>
            {isGeneratingText ? (
              <Loader2 className="w-4 h-4 animate-spin text-[#007AFF]" />
            ) : (
              <Send onClick={handleSendTextMessage} className="w-4 h-4 text-[#444444] cursor-pointer hover:text-[#007AFF] transition-colors" />
            )}
          </form>

          <div className="flex flex-col items-center gap-1">
            <button
              type="button"
              onClick={!isPushToTalk ? (status === ConnectionStatus.CONNECTED ? stopConversation : startConversation) : undefined}
              onPointerDown={isPushToTalk ? () => { if (status === ConnectionStatus.IDLE) startConversation(); } : undefined}
              onPointerUp={isPushToTalk ? () => { if (status !== ConnectionStatus.IDLE) stopConversation(); } : undefined}
              onPointerLeave={isPushToTalk ? () => { if (status !== ConnectionStatus.IDLE) stopConversation(); } : undefined}
              onPointerCancel={isPushToTalk ? () => { if (status !== ConnectionStatus.IDLE) stopConversation(); } : undefined}
              disabled={status === ConnectionStatus.CONNECTING}
              className={`w-14 h-14 rounded-2xl flex items-center justify-center shadow-2xl transition-all duration-500 ${status === ConnectionStatus.CONNECTED ? 'bg-[#007AFF] text-white voice-orb-active' : 'bg-[#111111] text-[#888888] border border-[#262626] hover:border-[#444444]'}`}
            >
              {status === ConnectionStatus.CONNECTING ? <Loader2 className="w-5 h-5 animate-spin" /> : status === ConnectionStatus.CONNECTED ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
            </button>
            <span className="text-[9px] font-black uppercase tracking-widest text-[#444444]">
              {status === ConnectionStatus.CONNECTED ? (isSpeaking ? 'Speaking' : 'Listening') : (isPushToTalk ? 'Hold' : 'Voice')}
            </span>
          </div>
        </div>

        {errorMessage && (
          <div className="absolute top-24 left-1/2 -translate-x-1/2 px-6 py-2 bg-rose-500/10 border border-rose-500/20 rounded-full text-[10px] font-bold text-rose-400 uppercase tracking-widest animate-in fade-in slide-in-from-top-4">
            {errorMessage}
          </div>
        )}
      </main>
    </div>
  );
};

export default App;