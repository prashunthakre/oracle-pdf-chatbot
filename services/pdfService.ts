// services/pdfService.ts
import * as pdfjsLib from 'pdfjs-dist';
import { PdfData, PdfChunk } from '../types';

// Configure PDF.js worker - using public directory for reliability
// Worker file is copied to public/pdf.worker.min.mjs during setup
console.log('🔧 Configuring PDF.js worker...');
console.log('📦 PDF.js version:', pdfjsLib.version);
console.log('🔗 Worker source will be set to: /pdf.worker.min.mjs');
// Use Vite-resolved URL to avoid dev-server path/import issues.
// Keep absolute-path fallback for safety.
try {
  pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('/pdf.worker.min.mjs', import.meta.url).toString();
} catch {
  pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
}

console.log('✅ Worker configured successfully');

export interface PdfProcessingOptions {
  signal?: AbortSignal;
  chunkMaxSize?: number;
  chunkOverlapSize?: number;
  yieldEveryPages?: number;
  onProgress?: (info: { stage: string; percent: number }) => void;
}

const cleanText = (text: string): string => {
  return text.replace(/\s+/g, ' ').trim();
};

const chunkText = (
  text: string,
  maxSize: number,
  overlap: number,
  pageStart: number
): PdfChunk[] => {
  const chunks: PdfChunk[] = [];
  if (!text) return chunks;

  let startIndex = 0;
  while (startIndex < text.length) {
    const end = Math.min(startIndex + maxSize, text.length);
    const chunkContent = text.slice(startIndex, end);

    chunks.push({
      text: chunkContent,
      pageStart,
      pageEnd: pageStart
    });

    if (end === text.length) break;
    startIndex += maxSize - overlap;
  }
  return chunks;
};

export const extractTextFromPdf = async (
  file: File,
  options: PdfProcessingOptions = {}
): Promise<Omit<PdfData, 'id'>> => {
  try {
    const arrayBuffer = await file.arrayBuffer();

    const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
    const pdf = await loadingTask.promise;

    const numPages = pdf.numPages;
    const chunks: PdfChunk[] = [];
    let fullText = '';

    for (let i = 1; i <= numPages; i++) {
      if (options.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      const page = await pdf.getPage(i);
      const textContent = await page.getTextContent();

      const pageText = textContent.items
        .map((item: any) => item.str)
        .join(' ');

      const cleaned = cleanText(pageText);
      fullText += cleaned + ' ';

      const pageChunks = chunkText(
        cleaned,
        options.chunkMaxSize || 800,
        options.chunkOverlapSize || 150,
        i
      );

      chunks.push(...pageChunks);

      if (options.onProgress) {
        options.onProgress({
          stage: 'extract',
          percent: (i / numPages) * 100
        });
      }
    }

    return {
      name: file.name,
      content: fullText.trim(),
      pageCount: numPages,
      chunks,
      sections: []
    };
  } catch (error: any) {
    console.error('PDF processing error details:', {
      fileName: file.name,
      fileSize: file.size,
      fileType: file.type,
      errorName: error?.name,
      errorMessage: error?.message,
      errorStack: error?.stack
    });

    // Re-throw with more context
    if (error?.name === 'AbortError') {
      throw error;
    }

    throw new Error(`PDF processing failed: ${error?.message || 'Unknown error'}`);
  }
};
