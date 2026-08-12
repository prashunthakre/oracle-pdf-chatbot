
export enum ConnectionStatus {
  IDLE = 'IDLE',
  CONNECTED = 'CONNECTED',
  CONNECTING = 'CONNECTING',
  ERROR = 'ERROR'
}

export interface TranscriptionItem {
  type: 'user' | 'model';
  text: string;
}

export interface PdfChunk {
  text: string;
  embedding?: number[];
  pageStart?: number;
  pageEnd?: number;
}

export interface PdfData {
  id: string;
  name: string;
  content: string;
  pageCount: number;
  chunks: PdfChunk[];
  sections?: { title: string; page: number }[];
  category?: string;
}
