/**
 * Deterministic pseudo-random waveform generation for *illustrations only*
 * (landing page timeline, project card thumbnails). Real waveforms are
 * computed from decoded audio in a later milestone.
 */

/** Mulberry32 PRNG — small, fast and deterministic for a given seed. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface WaveformOptions {
  /** Number of bars. */
  bars: number;
  seed: number;
  /** Minimum normalized height, 0..1. */
  floor?: number;
  /** Overall loudness envelope: 'song' has an intro, body and outro. */
  envelope?: 'flat' | 'song' | 'swell';
}

/** Returns normalized bar heights in the range [floor, 1]. */
export function generateWaveform({ bars, seed, floor = 0.08, envelope = 'song' }: WaveformOptions): number[] {
  const rand = mulberry32(seed);
  const out: number[] = [];
  let smooth = 0.5;
  for (let i = 0; i < bars; i++) {
    const x = bars <= 1 ? 0 : i / (bars - 1);
    let env = 1;
    if (envelope === 'song') {
      // Fade-in intro, fuller body with gentle sections, fade-out outro.
      const intro = Math.min(1, x / 0.12);
      const outro = Math.min(1, (1 - x) / 0.1);
      const sections = 0.78 + 0.22 * Math.sin(x * Math.PI * 5 + seed);
      env = Math.min(intro, outro) * sections;
    } else if (envelope === 'swell') {
      env = 0.35 + 0.65 * Math.sin(x * Math.PI);
    }
    // Beat-like transients on top of smoothed noise.
    const beat = i % 4 === 0 ? 0.25 : 0;
    smooth = smooth * 0.55 + rand() * 0.45;
    const v = Math.min(1, (smooth * 0.85 + beat * rand()) * env);
    out.push(floor + (1 - floor) * v);
  }
  return out;
}
