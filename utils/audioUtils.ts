
export const decode = (base64: string): ArrayBuffer => {
    const binaryString = window.atob(base64);
    const len = binaryString.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
        bytes[i] = binaryString.charCodeAt(i);
    }
    return bytes.buffer;
};

export const decodeAudioData = async (
    arrayBuffer: ArrayBuffer,
    audioContext: AudioContext,
    sampleRate: number = 24000,
    channels: number = 1
): Promise<AudioBuffer> => {
    // Decoding typically happens in AudioContext's sample rate, 
    // but here we just wrap the native decodeAudioData
    // The arguments sampleRate and channels are often for *encoding* or raw PCM, 
    // but decodeAudioData parses headers.
    // If raw PCM was intended, we'd need a different approach.
    // Assuming the backend sends a format browser can decode (like WAV/MP3) or raw PCM with header.
    // If it's raw PCM, we need to manually create the buffer.

    try {
        // Try native decode first
        return await audioContext.decodeAudioData(arrayBuffer);
    } catch (e) {
        // Fallback or assume raw PCM if header parsing checks fail?
        // For GenAI Live API, it often sends raw PCM.
        // Let's assume 16-bit PCM if decode fails, or just implement raw consumer.

        // Simple RAW PCM implementation (16-bit signed, little-endian)
        const int16 = new Int16Array(arrayBuffer);
        const float32 = new Float32Array(int16.length);
        for (let i = 0; i < int16.length; i++) {
            float32[i] = int16[i] / 32768;
        }

        const buffer = audioContext.createBuffer(channels, float32.length, sampleRate);
        buffer.copyToChannel(float32, 0);
        return buffer;
    }
};

export const createAudioBlob = (inputData: Float32Array): Blob => {
    // Convert Float32 to PCM 16-bit
    const pcm16 = new Int16Array(inputData.length);
    for (let i = 0; i < inputData.length; i++) {
        let s = Math.max(-1, Math.min(1, inputData[i]));
        pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
    }

    // Create a Blob from the PCM data
    // The MIME type 'audio/pcm' is often used, or specifically for Gemini Live API we might need just the raw bytes in a blob
    // The API expects 'audio/pcm; rate=16000' usually, passing just the blob with raw bytes is correct for `mimeType` param usage elsewhere.
    return new Blob([pcm16.buffer], { type: 'audio/pcm' });
};
