import { memo, useId, useMemo } from 'react';
import { generateWaveform, type WaveformOptions } from '@/lib/waveform';
import { cn } from '@/lib/cn';

interface WaveformProps extends Partial<Pick<WaveformOptions, 'envelope' | 'floor'>> {
  seed: number;
  bars?: number;
  /** Two colors for a horizontal gradient fill. */
  from?: string;
  to?: string;
  className?: string;
  /** Mirror bars around the center line like a classic audio waveform. */
  mirrored?: boolean;
  /** Fraction (0..1) of the waveform rendered as "played" (full opacity). */
  progress?: number;
}

/**
 * Decorative SVG waveform used in illustrations and thumbnails.
 * It scales to its container (preserveAspectRatio="none").
 */
export const Waveform = memo(function Waveform({
  seed,
  bars = 96,
  from = '#8b5cf6',
  to = '#22d3ee',
  className,
  mirrored = true,
  envelope,
  floor,
  progress,
}: WaveformProps) {
  const gradientId = useId();
  const heights = useMemo(() => generateWaveform({ bars, seed, envelope, floor }), [bars, seed, envelope, floor]);
  const barWidth = 0.62;

  return (
    <svg
      viewBox={`0 0 ${bars} 100`}
      preserveAspectRatio="none"
      className={cn('block h-full w-full', className)}
      aria-hidden
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor={from} />
          <stop offset="1" stopColor={to} />
        </linearGradient>
      </defs>
      <g fill={`url(#${gradientId})`}>
        {heights.map((h, i) => {
          const height = mirrored ? h * 92 : h * 96;
          const y = mirrored ? 50 - height / 2 : 100 - height;
          const played = progress === undefined || i / bars <= progress;
          return (
            <rect
              key={i}
              x={i + (1 - barWidth) / 2}
              y={y}
              width={barWidth}
              height={height}
              rx={0.3}
              opacity={played ? 1 : 0.35}
            />
          );
        })}
      </g>
    </svg>
  );
});
