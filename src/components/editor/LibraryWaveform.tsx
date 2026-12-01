import { memo, useEffect, useRef } from 'react';
import WaveSurfer from 'wavesurfer.js';
import { cn } from '@/lib/cn';

interface LibraryWaveformProps {
  peaks: number[];
  durationSec: number;
  isSelected?: boolean;
  progressFraction?: number;
  className?: string;
}

/**
 * Lightweight WaveSurfer.js waveform row for the Audio Library panel.
 *
 * Uses WaveSurfer in peaks-only rendering mode (`peaks` + `duration`) so it
 * draws the real waveform extracted from the uploaded audio without decoding
 * or keeping a media element in memory for every item in the library.
 */
export const LibraryWaveform = memo(function LibraryWaveform({
  peaks,
  durationSec,
  isSelected = false,
  progressFraction = 0,
  className,
}: LibraryWaveformProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WaveSurfer | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || peaks.length === 0) return;

    const ws = WaveSurfer.create({
      container,
      height: 32,
      waveColor: isSelected ? '#a78bfa' : '#6d7299',
      progressColor: '#22d3ee',
      cursorWidth: 0,
      barWidth: 2,
      barGap: 1,
      barRadius: 2,
      normalize: true,
      interact: false,
      peaks: [peaks],
      duration: Math.max(0.1, durationSec),
    });

    wsRef.current = ws;

    return () => {
      wsRef.current = null;
      try {
        ws.destroy();
      } catch {
        // Ignore destroy errors on unmount
      }
    };
  }, [peaks, durationSec, isSelected]);

  useEffect(() => {
    const ws = wsRef.current;
    if (!ws || durationSec <= 0) return;
    try {
      const clamped = Math.max(0, Math.min(1, progressFraction));
      ws.setTime(clamped * durationSec);
    } catch {
      // Ignore setTime before ready
    }
  }, [progressFraction, durationSec]);

  return (
    <div
      ref={containerRef}
      data-testid="library-waveform"
      className={cn('h-8 w-full overflow-hidden rounded-md', className)}
    />
  );
});
