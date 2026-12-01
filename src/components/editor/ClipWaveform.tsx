import { memo, useId, useMemo } from 'react';
import { sliceWaveformPeaksForClip } from '@/lib/timelineEditing';
import { cn } from '@/lib/cn';

interface ClipWaveformProps {
  peaks: readonly number[];
  assetDurationSec: number;
  sourceStartSec: number;
  clipDurationSec: number;
  color: string;
  className?: string;
}

/**
 * Renders the real waveform of an audio clip inside a timeline track lane,
 * sliced dynamically to match the clip's visible trimmed `[sourceStart, sourceEnd]`
 * window.
 */
export const ClipWaveform = memo(function ClipWaveform({
  peaks,
  assetDurationSec,
  sourceStartSec,
  clipDurationSec,
  color,
  className,
}: ClipWaveformProps) {
  const gradientId = useId();

  const slicedPeaks = useMemo(() => {
    const raw = sliceWaveformPeaksForClip(
      peaks,
      assetDurationSec,
      sourceStartSec,
      clipDurationSec,
    );
    // Downsample to at most 140 bars so SVG rendering stays fast at any zoom level
    const maxBars = 140;
    if (raw.length <= maxBars) return raw;
    const out: number[] = new Array(maxBars);
    const step = raw.length / maxBars;
    for (let i = 0; i < maxBars; i++) {
      const start = Math.floor(i * step);
      const end = Math.min(raw.length, Math.floor((i + 1) * step));
      let max = 0;
      for (let j = start; j < end; j++) {
        const v = raw[j] ?? 0;
        if (v > max) max = v;
      }
      out[i] = max;
    }
    return out;
  }, [peaks, assetDurationSec, sourceStartSec, clipDurationSec]);

  const count = Math.max(1, slicedPeaks.length);
  const barWidth = 0.66;

  return (
    <svg
      viewBox={`0 0 ${count} 100`}
      preserveAspectRatio="none"
      data-testid="clip-waveform-svg"
      data-peak-count={count}
      className={cn('block h-full w-full', className)}
      aria-hidden
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor={color} />
          <stop offset="1" stopColor="#22d3ee" />
        </linearGradient>
      </defs>
      <g fill={`url(#${gradientId})`}>
        {slicedPeaks.map((amp, i) => {
          const clamped = Math.max(0.06, Math.min(1, amp));
          const height = clamped * 88;
          const y = 50 - height / 2;
          return (
            <rect
              key={i}
              x={i + (1 - barWidth) / 2}
              y={y}
              width={barWidth}
              height={height}
              rx={0.25}
              opacity={0.9}
            />
          );
        })}
      </g>
    </svg>
  );
});
