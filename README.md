# 🔮 Oracle PDF Chatbot

An AI-powered PDF document assistant with voice support, built with React + Vite and powered by Google Gemini AI.

## ✨ Features

- 📄 **PDF Upload & Indexing** — Upload PDFs and index them with local embeddings (edge AI, no server needed)
- 🔍 **Semantic Search** — Ask questions and get relevant answers from your documents
- 🎙️ **Voice Input (Speech-to-Text)** — Speak your questions in English or Hindi using the in-bar mic button
- 🔊 **Live Voice Conversation** — Real-time two-way voice conversation using Gemini Native Audio
- 🤖 **General AI Fallback** — If a question isn't in the document, Oracle answers using general AI knowledge
- 🌐 **EN / HI Language Toggle** — Switch between English and Hindi voice recognition instantly
- 💾 **Persistent Chat + Documents** — Chat history and documents are saved locally across sessions

## 🚀 Getting Started

### 1. Clone the repo
```bash
git clone https://github.com/YOUR_USERNAME/oracle-pdf-chatbot.git
cd oracle-pdf-chatbot
```

### 2. Install dependencies
```bash
npm install
```

### 3. Set your Gemini API Key
Create a `.env.local` file in the root of the project:
```env
VITE_GEMINI_API_KEY=your_api_key_here
```
Get your free API key at: [https://aistudio.google.com/apikey](https://aistudio.google.com/apikey)

### 4. Run locally
```bash
npm run dev
```
Open [http://localhost:3000](http://localhost:3000)

## 🌐 Deploy to Vercel

1. Push this repo to GitHub
2. Go to [vercel.com](https://vercel.com) and import the repository
3. In Vercel project settings → **Environment Variables**, add:
   - `VITE_GEMINI_API_KEY` = `your_api_key_here`
4. Deploy! ✅

## 🛠️ Tech Stack

- **Frontend**: React 19, TypeScript, Vite
- **AI**: Google Gemini 2.5 Flash (text + native audio)
- **Embeddings**: @xenova/transformers (runs locally in browser)
- **PDF Parsing**: pdfjs-dist
- **Storage**: IndexedDB (documents), localStorage (chat)
- **Voice**: Web Speech API (dictation) + Gemini Live API (conversation)

## 📁 Project Structure

```
├── App.tsx              # Main application component
├── components/
│   └── Waveform.tsx     # Audio waveform visualizer
├── services/
│   ├── embeddingService.ts  # Local AI embeddings
│   ├── idbService.ts        # IndexedDB storage
│   └── pdfService.ts        # PDF text extraction
├── utils/
│   ├── audioUtils.ts    # Audio encoding/decoding
│   ├── uuid.ts          # UUID generation
│   └── vectorUtils.ts   # Cosine similarity
└── types.ts             # TypeScript types
```
