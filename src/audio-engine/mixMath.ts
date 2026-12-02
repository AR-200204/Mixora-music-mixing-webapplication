import type { FadeCurve, ProjectClip, ProjectTrack } from '@/types/project';
import { getClipPreservePitch, getClipTempoRatio, isClipTempoStretched } from '@/lib/beatGrid';
import type { ClipPlaybackPlan } from './types';

/**
 * Pure mixing / timing math used by the audio engine.
 * No Web Audio objects here, so everything is unit-testable and reused by
 * both realtime playback and (later) offline export.
 */

/** Number of linear segments used to approximate non-linear fade curves. */
export const CURVE_SEGMENTS = 24;

/**
 * Resolves the effective gain of every track from volume, mute and solo.
 *
 * Rules:
 * - A muted track is always silent (mute wins over solo).
 * - If any track is soloed, only soloed tracks are audible.
 * - Several soloed tracks play together.
 */
export function resolveTrackGains(tracks: readonly ProjectTrack[]): Map<string, number> {
  const anySolo = tracks.some((t) => t.solo && !t.mute);
  const gains = new Map<string, number>();
  for (const track of tracks) {
    let gain = clampGain(track.volume);
    if (track.mute) gain = 0;
    else if (anySolo && !track.solo) gain = 0;
    gains.set(track.id, gain);
  }
  return gains;
}

export function clampGain(value: number, max = 4): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(max, value));
}

/** Shape function for a fade, mapping x ∈ [0,1] → gain factor ∈ [0,1]. */
export function curveValue(curve: FadeCurve, x: number): number {
  const t = Math.max(0, Math.min(1, x));
  switch (curve) {
    case 'equalPower':
      return Math.sin((t * Math.PI) / 2);
    case 'exponential':
      return t * t;
    case 'linear':
    default:
      return t;
  }
}

/** Fade durations scaled down proportionally if they would overlap inside the clip. */
export function normalizedFades(clip: Pick<ProjectClip, 'duration' | 'fadeIn' | 'fadeOut'>, duration = clip.duration) {
  let fadeIn = Math.max(0, clip.fadeIn?.duration ?? 0);
  let fadeOut = Math.max(0, clip.fadeOut?.duration ?? 0);
  const total = fadeIn + fadeOut;
  if (duration <= 0) return { fadeIn: 0, fadeOut: 0 };
  if (total > duration) {
    const scale = duration / total;
    fadeIn *= scale;
    fadeOut *= scale;
  }
  return { fadeIn, fadeOut };
}

/**
 * Envelope factor (0..1, excluding `clip.gain`) at clip-local time `t`.
 */
export function clipEnvelopeAt(
  clip: Pick<ProjectClip, 'duration' | 'fadeIn' | 'fadeOut'>,
  t: number,
  duration = clip.duration,
): number {
  if (t < 0 || t > duration) return 0;
  const { fadeIn, fadeOut } = normalizedFades(clip, duration);
  let factor = 1;
  if (fadeIn > 0 && t < fadeIn) factor *= curveValue(clip.fadeIn.curve, t / fadeIn);
  if (fadeOut > 0 && t > duration - fadeOut) factor *= curveValue(clip.fadeOut.curve, (duration - t) / fadeOut);
  return factor;
}

export interface EnvelopePoint {
  /** Clip-local time in seconds. */
  t: number;
  /** Envelope factor (0..1), excluding `clip.gain`. */
  v: number;
}

/**
 * Breakpoints (clip-local, strictly after `fromLocal`) describing the fade
 * envelope as a sequence of linear ramps. Linear fades need two points; other
 * curves are approximated with `CURVE_SEGMENTS` segments, which is inaudible
 * and avoids `setValueCurveAtTime` overlap restrictions.
 */
export function buildEnvelopeBreakpoints(
  clip: Pick<ProjectClip, 'duration' | 'fadeIn' | 'fadeOut'>,
  fromLocal: number,
  duration = clip.duration,
): EnvelopePoint[] {
  const { fadeIn, fadeOut } = normalizedFades(clip, duration);
  const times = new Set<number>();

  const addRegion = (start: number, end: number, curve: FadeCurve) => {
    const segments = curve === 'linear' ? 1 : CURVE_SEGMENTS;
    for (let i = 0; i <= segments; i++) times.add(start + ((end - start) * i) / segments);
  };

  if (fadeIn > 0) addRegion(0, fadeIn, clip.fadeIn.curve);
  if (fadeOut > 0) addRegion(duration - fadeOut, duration, clip.fadeOut.curve);

  return [...times]
    .filter((t) => t > fromLocal + 1e-6 && t <= duration + 1e-9)
    .sort((a, b) => a - b)
    .map((t) => ({ t, v: clipEnvelopeAt(clip, t, duration) }));
}

/**
 * Clip length actually playable (in timeline seconds), clamped to the playback
 * buffer (original buffer for 1.0× or Varispeed; WSOLA-stretched buffer when
 * `tempoRatio !== 1` and `preservePitch !== false`).
 */
export function effectiveClipDuration(
  clip: Pick<ProjectClip, 'duration' | 'offset' | 'tempoRatio' | 'preservePitch'>,
  bufferDuration?: number,
): number {
  const declared = Math.max(0, clip.duration);
  if (bufferDuration === undefined) return declared;
  const ratio = getClipTempoRatio(clip);
  const stretched = isClipTempoStretched(clip);
  const preservePitch = getClipPreservePitch(clip);

  if (stretched && preservePitch) {
    // Buffer is already time-stretched to length `origDuration / ratio`
    const stretchedOffset = Math.max(0, clip.offset) / ratio;
    return Math.max(0, Math.min(declared, bufferDuration - stretchedOffset));
  }
  if (stretched && !preservePitch) {
    // Varispeed plays original buffer at `playbackRate = ratio`
    const remainingTimeline = (bufferDuration - Math.max(0, clip.offset)) / ratio;
    return Math.max(0, Math.min(declared, remainingTimeline));
  }
  return Math.max(0, Math.min(declared, bufferDuration - Math.max(0, clip.offset)));
}

/**
 * Computes how a clip should start when the playhead is at `position`
 * (timeline seconds). Returns `null` if the clip has already finished.
 */
export function computeClipPlayback(
  clip: Pick<ProjectClip, 'start' | 'duration' | 'offset' | 'tempoRatio' | 'preservePitch'>,
  position: number,
  bufferDuration?: number,
): ClipPlaybackPlan | null {
  const effectiveDuration = effectiveClipDuration(clip, bufferDuration);
  if (effectiveDuration <= 0) return null;
  const clipEnd = clip.start + effectiveDuration;
  if (position >= clipEnd - 1e-6) return null;
  const localStart = Math.max(0, position - clip.start);
  const playDuration = effectiveDuration - localStart;
  const ratio = getClipTempoRatio(clip);
  const stretched = isClipTempoStretched(clip);
  const preservePitch = getClipPreservePitch(clip);

  if (stretched && preservePitch) {
    return {
      localStart,
      sourceOffset: Math.max(0, clip.offset) / ratio + localStart,
      playDuration,
      effectiveDuration,
      playbackRate: 1,
      bufferDurationToRead: playDuration,
    };
  }

  if (stretched && !preservePitch) {
    return {
      localStart,
      sourceOffset: Math.max(0, clip.offset) + localStart * ratio,
      playDuration,
      effectiveDuration,
      playbackRate: ratio,
      bufferDurationToRead: playDuration * ratio,
    };
  }

  return {
    localStart,
    sourceOffset: Math.max(0, clip.offset) + localStart,
    playDuration,
    effectiveDuration,
    playbackRate: 1,
    bufferDurationToRead: playDuration,
  };
}

/** End time of the last clip on the timeline. */
export function computeTimelineDuration(clips: Iterable<Pick<ProjectClip, 'start' | 'duration'>>): number {
  let end = 0;
  for (const clip of clips) end = Math.max(end, clip.start + Math.max(0, clip.duration));
  return end;
}

/** Stable signature of everything about a clip that affects how it sounds. */
export function clipSignature(clip: ProjectClip): string {
  return JSON.stringify([
    clip.trackId,
    clip.assetId,
    clip.start,
    clip.offset,
    clip.duration,
    clip.gain,
    clip.fadeIn?.duration,
    clip.fadeIn?.curve,
    clip.fadeOut?.duration,
    clip.fadeOut?.curve,
    getClipTempoRatio(clip),
    getClipPreservePitch(clip),
  ]);
}

export function gainToDb(gain: number): number {
  if (gain <= 0.00001) return -Infinity;
  return 20 * Math.log10(gain);
}

export function formatGainDb(gain: number): string {
  const db = gainToDb(gain);
  if (!Number.isFinite(db)) return '−∞ dB';
  const rounded = Math.round(db * 10) / 10;
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)} dB`;
}
