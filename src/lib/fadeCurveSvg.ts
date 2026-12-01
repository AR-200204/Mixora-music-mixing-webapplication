import { curveValue } from '@/audio-engine/mixMath';
import type { FadeCurve } from '@/types/project';

/**
 * Builds SVG path strings (`d` attributes in a `0..100 x 0..100` viewBox) for
 * rendering true fade-in and fade-out curve shapes (`linear`, `equalPower`, `exponential`)
 * directly on timeline clips.
 */
export function buildFadeCurveSvgPaths(options: {
  fadeInPct: number;
  fadeInCurve: FadeCurve;
  fadeOutPct: number;
  fadeOutCurve: FadeCurve;
}): {
  fadeInLinePath: string | null;
  fadeInShadePath: string | null;
  fadeOutLinePath: string | null;
  fadeOutShadePath: string | null;
} {
  const steps = 16;
  let fadeInLinePath: string | null = null;
  let fadeInShadePath: string | null = null;

  if (options.fadeInPct > 0.1) {
    const w = Math.min(100, options.fadeInPct);
    const pts: string[] = [];
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const x = (u * w).toFixed(2);
      const gain = curveValue(options.fadeInCurve, u);
      const y = ((1 - gain) * 100).toFixed(2);
      pts.push(`${i === 0 ? 'M' : 'L'} ${x} ${y}`);
    }
    fadeInLinePath = pts.join(' ');
    fadeInShadePath = `M 0 0 L ${w.toFixed(2)} 0 ${pts
      .slice()
      .reverse()
      .map((p) => p.replace(/^[ML]/, 'L'))
      .join(' ')} Z`;
  }

  let fadeOutLinePath: string | null = null;
  let fadeOutShadePath: string | null = null;

  if (options.fadeOutPct > 0.1) {
    const w = Math.min(100, options.fadeOutPct);
    const startX = 100 - w;
    const pts: string[] = [];
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const x = (startX + u * w).toFixed(2);
      const gain = curveValue(options.fadeOutCurve, 1 - u);
      const y = ((1 - gain) * 100).toFixed(2);
      pts.push(`${i === 0 ? 'M' : 'L'} ${x} ${y}`);
    }
    fadeOutLinePath = pts.join(' ');
    fadeOutShadePath = `M ${startX.toFixed(2)} 0 L 100 0 L 100 100 ${pts
      .slice()
      .reverse()
      .map((p) => p.replace(/^[ML]/, 'L'))
      .join(' ')} Z`;
  }

  return {
    fadeInLinePath,
    fadeInShadePath,
    fadeOutLinePath,
    fadeOutShadePath,
  };
}
