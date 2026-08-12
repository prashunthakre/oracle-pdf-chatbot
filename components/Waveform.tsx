
import React, { useRef, useEffect } from 'react';

interface WaveformProps {
    isActive: boolean;
    isSpeaking: boolean;
}

const Waveform: React.FC<WaveformProps> = ({ isActive, isSpeaking }) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        let animationId: number;
        let phase = 0;

        // Set clearer canvas resolution
        const dpr = window.devicePixelRatio || 1;
        const rect = canvas.getBoundingClientRect();
        canvas.width = rect.width * dpr;
        canvas.height = rect.height * dpr;
        ctx.scale(dpr, dpr);

        const draw = () => {
            if (!isActive && !isSpeaking) {
                // Flat line when inactive
                ctx.clearRect(0, 0, rect.width, rect.height);
                ctx.beginPath();
                ctx.moveTo(0, rect.height / 2);
                ctx.lineTo(rect.width, rect.height / 2);
                ctx.strokeStyle = '#262626';
                ctx.lineWidth = 2;
                ctx.stroke();
                return;
            }

            const width = rect.width;
            const height = rect.height;
            const centerY = height / 2;

            ctx.clearRect(0, 0, width, height);
            ctx.lineWidth = 2;

            // Create gradient
            const gradient = ctx.createLinearGradient(0, 0, width, 0);
            gradient.addColorStop(0, '#007AFF');
            gradient.addColorStop(0.5, '#60A5FA');
            gradient.addColorStop(1, '#007AFF');
            ctx.strokeStyle = gradient;

            ctx.beginPath();

            // Amount of movement
            const amplitude = isSpeaking ? 20 : (isActive ? 5 : 0);
            const frequency = isSpeaking ? 0.05 : 0.02;
            const speed = isSpeaking ? 0.2 : 0.05;

            phase += speed;

            for (let x = 0; x < width; x++) {
                // Compose multiple sine waves for organic look
                const y = centerY +
                    Math.sin(x * frequency + phase) * amplitude * Math.sin(x / width * Math.PI) +
                    Math.sin(x * frequency * 2 + phase * 1.5) * (amplitude * 0.5) * Math.sin(x / width * Math.PI);

                if (x === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            }

            ctx.stroke();
            animationId = requestAnimationFrame(draw);
        };

        draw();

        return () => {
            cancelAnimationFrame(animationId);
        };
    }, [isActive, isSpeaking]);

    return (
        <div className="w-full h-16 bg-[#0F0F0F] rounded-xl border border-[#262626] overflow-hidden">
            <canvas ref={canvasRef} className="w-full h-full" />
        </div>
    );
};

export default Waveform;
