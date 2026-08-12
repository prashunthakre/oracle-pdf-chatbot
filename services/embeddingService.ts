
import { pipeline, env } from '@xenova/transformers';

// Configure transformers.js to use CDN properly
env.useBrowserCache = true;
env.allowLocalModels = false;

class EmbeddingService {
    private pipe: any = null;
    private progressCallback: ((progress: number) => void) | null = null;

    setOnProgress(cb: (progress: number) => void) {
        this.progressCallback = cb;
    }

    isReady() {
        return this.pipe !== null;
    }

    async init() {
        if (this.pipe) return;
        try {
            console.log('🤖 Initializing embedding model...');
            console.log('⚠️ Note: Model download may take time on first load (50-100 MB)');
            this.pipe = await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2', {
                progress_callback: (data: any) => {
                    if (data.status === 'progress' && this.progressCallback) {
                        this.progressCallback(data.progress);
                    }
                }
            });
            console.log('✅ Embedding model loaded successfully!');
        } catch (e) {
            console.warn("⚠️ Embedding model failed to load. App will work with keyword search only.", e);
            // Don't throw - allow app to continue without embeddings
            this.pipe = null;
        }
    }

    async getEmbedding(text: string): Promise<number[]> {
        if (!this.pipe) {
            await this.init();
        }
        // If still no pipe after init, return dummy embedding (zeros)
        if (!this.pipe) {
            console.warn('⚠️ Embedding model not available, using keyword search only');
            return new Array(384).fill(0); // MiniLM-L6-v2 produces 384-dim vectors
        }
        const result = await this.pipe(text, { pooling: 'mean', normalize: true });
        return Array.from(result.data);
    }

    async getBatchEmbeddings(texts: string[]): Promise<number[][]> {
        if (!this.pipe) await this.init();
        // Process sequentially or in small batches if needed to avoid blocking? 
        // Transformers.js pipeline can handle batches but simple loop is safer for now for browser
        const embeddings: number[][] = [];
        for (const text of texts) {
            embeddings.push(await this.getEmbedding(text));
        }
        return embeddings;
    }
}

export const embeddingService = new EmbeddingService();
