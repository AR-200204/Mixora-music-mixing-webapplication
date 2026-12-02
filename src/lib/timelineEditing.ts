import { createId } from '@/lib/id';
import { getEffectiveAssetBpm } from '@/audio/bpmDetector';
import {
  adoptProjectBpmIfEmpty,
  clampTempoRatio,
  computeAlignedClipStart,
  getClipPreservePitch,
  getClipTempoRatio,
  getProjectBeatGrid,
} from '@/lib/beatGrid';
import type {
  AudioAssetRecord,
  FadeCurve,
  FadeSpec,
  ProjectClip,
  ProjectRecord,
} from '@/types/project';

/** Minimum allowed duration of a clip after trimming or splitting (seconds). */
export const MIN_CLIP_DURATION_SEC = 0.1;

/** Custom drag-and-drop MIME type used when dragging an audio asset from the library onto a track. */
export const MIXORA_ASSET_DRAG_MIME = 'application/x-mixora-asset-id';

/** Rounds a time value in seconds to millisecond precision to prevent floating-point drift. */
export function roundTimeSec(sec: number): number {
  if (!Number.isFinite(sec)) return 0;
  return Math.round(Math.max(0, sec) * 1000) / 1000;
}

/**
 * Returns the source start (`offset`) and source end (`offset + duration * tempoRatio`)
 * in seconds within the original audio asset.
 */
export function getClipSourceBounds(
  clip: Pick<ProjectClip, 'offset' | 'duration' | 'tempoRatio'>,
): {
  sourceStart: number;
  sourceEnd: number;
} {
  const ratio = getClipTempoRatio(clip);
  const sourceStart = roundTimeSec(clip.offset);
  const sourceEnd = roundTimeSec(clip.offset + clip.duration * ratio);
  return { sourceStart, sourceEnd };
}

/**
 * Clamps fade-in and fade-out durations so their sum never exceeds `clipDuration`.
 */
export function clampFadesToDuration(
  fadeIn: FadeSpec,
  fadeOut: FadeSpec,
  clipDuration: number,
): { fadeIn: FadeSpec; fadeOut: FadeSpec } {
  const dur = Math.max(0, clipDuration);
  let inDur = Math.max(0, Math.min(dur, fadeIn.duration));
  let outDur = Math.max(0, Math.min(dur, fadeOut.duration));
  if (inDur + outDur > dur && inDur + outDur > 0) {
    const scale = dur / (inDur + outDur);
    inDur = roundTimeSec(inDur * scale);
    outDur = roundTimeSec(Math.max(0, dur - inDur));
  } else {
    inDur = roundTimeSec(inDur);
    outDur = roundTimeSec(outDur);
  }
  return {
    fadeIn: { ...fadeIn, duration: inDur },
    fadeOut: { ...fadeOut, duration: outDur },
  };
}

export interface AddClipOptions {
  id?: string;
  name?: string;
  timelineStart?: number;
  sourceStart?: number;
  sourceEnd?: number;
  gain?: number;
  fadeInSec?: number;
  fadeOutSec?: number;
}

/**
 * Creates a new `ProjectClip` from an `AudioAssetRecord` and adds it to `project.clips`.
 *
 * Defaults:
 * - `start` (`timelineStart`): based on drop position (clamped >= 0)
 * - `offset` (`sourceStart`): 0
 * - `sourceEnd`: `asset.durationSec` (`duration = sourceEnd - sourceStart`)
 * - `gain`: 1
 * - `fadeIn.duration` / `fadeOut.duration`: 0
 */
export function addClipFromAsset(
  project: ProjectRecord,
  trackId: string,
  asset: Pick<
    AudioAssetRecord,
    'id' | 'fileName' | 'durationSec' | 'detectedBpm' | 'manualBpm'
  >,
  options?: AddClipOptions,
): { project: ProjectRecord; clip: ProjectClip } {
  if (!project.tracks.some((t) => t.id === trackId)) {
    throw new Error(`Track "${trackId}" does not exist in project.`);
  }

  // M8.2: Automatically adopt the first song's detected/manual BPM as the project BPM
  // when adding the first clip to an empty project. The first song stays at 1.0× speed.
  const { project: projectWithBpm } = adoptProjectBpmIfEmpty(project, asset);

  const assetDur = Math.max(MIN_CLIP_DURATION_SEC, roundTimeSec(asset.durationSec));
  const timelineStart = roundTimeSec(Math.max(0, options?.timelineStart ?? 0));
  const sourceStart = roundTimeSec(
    Math.max(0, Math.min(assetDur - MIN_CLIP_DURATION_SEC, options?.sourceStart ?? 0)),
  );
  const rawSourceEnd = options?.sourceEnd ?? assetDur;
  const sourceEnd = roundTimeSec(
    Math.max(sourceStart + MIN_CLIP_DURATION_SEC, Math.min(assetDur, rawSourceEnd)),
  );
  const duration = roundTimeSec(sourceEnd - sourceStart);
  const gain = Math.max(0, Math.min(4, Number.isFinite(options?.gain) ? options!.gain! : 1));

  const { fadeIn, fadeOut } = clampFadesToDuration(
    { duration: Math.max(0, options?.fadeInSec ?? 0), curve: 'linear' },
    { duration: Math.max(0, options?.fadeOutSec ?? 0), curve: 'linear' },
    duration,
  );

  const clip: ProjectClip = {
    id: options?.id ?? createId('clp'),
    trackId,
    assetId: asset.id,
    name: (options?.name ?? asset.fileName).trim() || asset.fileName,
    start: timelineStart,
    offset: sourceStart,
    duration,
    gain,
    fadeIn,
    fadeOut,
    tempoRatio: 1,
    syncToProjectBpm: false,
    preservePitch: true,
  };

  return {
    clip,
    project: {
      ...projectWithBpm,
      clips: {
        ...projectWithBpm.clips,
        [clip.id]: clip,
      },
    },
  };
}

/**
 * Moves an existing clip to a new timeline start position (`>= 0`) and/or a different track.
 */
export function moveClipInProject(
  project: ProjectRecord,
  clipId: string,
  target: { start?: number; trackId?: string },
): ProjectRecord {
  const existing = project.clips[clipId];
  if (!existing) return project;

  const nextTrackId =
    target.trackId && project.tracks.some((t) => t.id === target.trackId)
      ? target.trackId
      : existing.trackId;
  const nextStart =
    target.start !== undefined ? roundTimeSec(Math.max(0, target.start)) : existing.start;

  if (nextTrackId === existing.trackId && nextStart === existing.start) {
    return project;
  }

  return {
    ...project,
    clips: {
      ...project.clips,
      [clipId]: {
        ...existing,
        trackId: nextTrackId,
        start: nextStart,
      },
    },
  };
}

/**
 * Non-destructively trims the beginning (left edge) of a clip by moving its
 * timeline start to `newTimelineStart` (or directly setting `newSourceStart`).
 *
 * Invariants preserved:
 * - The right edge on the timeline (`clip.start + clip.duration`) and in the
 *   source file (`sourceEnd = clip.offset + clip.duration`) stay fixed.
 * - `0 <= sourceStart <= sourceEnd - MIN_CLIP_DURATION_SEC`
 * - `timelineStart >= 0`
 * - `duration >= MIN_CLIP_DURATION_SEC`
 */
export function trimClipLeftInProject(
  project: ProjectRecord,
  clipId: string,
  newTimelineStart: number,
  minDurationSec: number = MIN_CLIP_DURATION_SEC,
): ProjectRecord {
  const clip = project.clips[clipId];
  if (!clip) return project;

  const ratio = getClipTempoRatio(clip);
  const rightTimelineEdge = clip.start + clip.duration;
  const sourceEnd = clip.offset + clip.duration * ratio;

  // Moving left edge by timeline `delta` shifts `offset` by `delta * ratio` and `start` by `delta`.
  // Cannot push `offset` below 0 or `start` below 0.
  const minAllowedDelta = -Math.min(clip.offset / ratio, clip.start);
  const maxAllowedDelta = Math.max(0, clip.duration - minDurationSec);

  const requestedDelta = newTimelineStart - clip.start;
  const clampedDelta = Math.max(minAllowedDelta, Math.min(maxAllowedDelta, requestedDelta));

  const nextStart = roundTimeSec(clip.start + clampedDelta);
  const nextOffset = roundTimeSec(Math.max(0, clip.offset + clampedDelta * ratio));
  const nextDuration = roundTimeSec(
    Math.max(
      minDurationSec,
      Math.min(rightTimelineEdge - nextStart, Math.max(0, sourceEnd - nextOffset) / ratio),
    ),
  );

  if (nextStart === clip.start && nextOffset === clip.offset && nextDuration === clip.duration) {
    return project;
  }

  const { fadeIn, fadeOut } = clampFadesToDuration(clip.fadeIn, clip.fadeOut, nextDuration);

  return {
    ...project,
    clips: {
      ...project.clips,
      [clipId]: {
        ...clip,
        start: nextStart,
        offset: nextOffset,
        duration: nextDuration,
        fadeIn,
        fadeOut,
      },
    },
  };
}

/**
 * Non-destructively trims the ending (right edge) of a clip.
 *
 * Invariants preserved:
 * - `clip.start` and `clip.offset` (`sourceStart`) stay fixed.
 * - `duration >= MIN_CLIP_DURATION_SEC`
 * - `sourceEnd = clip.offset + duration * tempoRatio <= assetDurationSec`
 */
export function trimClipRightInProject(
  project: ProjectRecord,
  clipId: string,
  newDurationSec: number,
  assetDurationSec: number,
  minDurationSec: number = MIN_CLIP_DURATION_SEC,
): ProjectRecord {
  const clip = project.clips[clipId];
  if (!clip) return project;

  const ratio = getClipTempoRatio(clip);
  const remainingSource =
    (Number.isFinite(assetDurationSec) && assetDurationSec > 0
      ? assetDurationSec
      : clip.offset + clip.duration * ratio) - clip.offset;
  const maxDurationFromAsset = Math.max(minDurationSec, remainingSource / ratio);
  const nextDuration = roundTimeSec(
    Math.max(minDurationSec, Math.min(maxDurationFromAsset, newDurationSec)),
  );

  if (nextDuration === clip.duration) {
    return project;
  }

  const { fadeIn, fadeOut } = clampFadesToDuration(clip.fadeIn, clip.fadeOut, nextDuration);

  return {
    ...project,
    clips: {
      ...project.clips,
      [clipId]: {
        ...clip,
        duration: nextDuration,
        fadeIn,
        fadeOut,
      },
    },
  };
}

/**
 * Checks whether a clip can be split at `playheadPositionSec`.
 * Both resulting segments must be at least `MIN_CLIP_DURATION_SEC` long.
 */
export function canSplitClipAtPlayhead(
  clip: Pick<ProjectClip, 'start' | 'duration'> | null | undefined,
  playheadPositionSec: number,
  minDurationSec: number = MIN_CLIP_DURATION_SEC,
): boolean {
  if (!clip || !Number.isFinite(playheadPositionSec)) return false;
  const clipStart = clip.start;
  const clipEnd = clip.start + clip.duration;
  return (
    playheadPositionSec >= clipStart + minDurationSec - 1e-6 &&
    playheadPositionSec <= clipEnd - minDurationSec + 1e-6
  );
}

/**
 * Splits `clipId` at `playheadPositionSec` into two contiguous clips referencing
 * the same audio asset:
 * - Left clip keeps the original `start`, `offset`, `gain`, and `fadeIn` (clamped),
 *   with `fadeOut = 0` at the cut point so there is no volume dip at the split.
 * - Right clip starts at `playheadPositionSec`, with `offset = original.offset + leftDuration`,
 *   `duration = original.duration - leftDuration`, original `gain`, `fadeIn = 0` at the cut point,
 *   and original `fadeOut` (clamped).
 */
export function splitClipAtPlayhead(
  project: ProjectRecord,
  clipId: string,
  playheadPositionSec: number,
  options?: { rightClipId?: string; minDurationSec?: number },
): {
  project: ProjectRecord;
  leftClip: ProjectClip;
  rightClip: ProjectClip;
} | null {
  const clip = project.clips[clipId];
  const minDur = options?.minDurationSec ?? MIN_CLIP_DURATION_SEC;
  if (!clip || !canSplitClipAtPlayhead(clip, playheadPositionSec, minDur)) {
    return null;
  }

  const splitPoint = roundTimeSec(playheadPositionSec);
  const leftDuration = roundTimeSec(splitPoint - clip.start);
  const rightDuration = roundTimeSec(clip.duration - leftDuration);

  if (leftDuration < minDur - 1e-6 || rightDuration < minDur - 1e-6) {
    return null;
  }

  const leftFades = clampFadesToDuration(
    clip.fadeIn,
    { duration: 0, curve: clip.fadeOut.curve },
    leftDuration,
  );
  const rightFades = clampFadesToDuration(
    { duration: 0, curve: clip.fadeIn.curve },
    clip.fadeOut,
    rightDuration,
  );

  const leftClip: ProjectClip = {
    ...clip,
    duration: leftDuration,
    fadeIn: leftFades.fadeIn,
    fadeOut: leftFades.fadeOut,
  };

  const ratio = getClipTempoRatio(clip);
  const rightClipId = options?.rightClipId ?? createId('clp');
  const rightClip: ProjectClip = {
    ...clip,
    id: rightClipId,
    start: splitPoint,
    offset: roundTimeSec(clip.offset + leftDuration * ratio),
    duration: rightDuration,
    fadeIn: rightFades.fadeIn,
    fadeOut: rightFades.fadeOut,
  };

  return {
    leftClip,
    rightClip,
    project: {
      ...project,
      clips: {
        ...project.clips,
        [leftClip.id]: leftClip,
        [rightClip.id]: rightClip,
      },
    },
  };
}

/**
 * Deletes a clip from `project.clips`. Does NOT touch `audioAssets` in IndexedDB.
 */
export function deleteClipFromProject(project: ProjectRecord, clipId: string): ProjectRecord {
  if (!project.clips[clipId]) return project;
  const nextClips = { ...project.clips };
  delete nextClips[clipId];
  return {
    ...project,
    clips: nextClips,
  };
}

export interface ClipPropertyPatch {
  name?: string;
  trackId?: string;
  timelineStart?: number;
  sourceStart?: number;
  sourceEnd?: number;
  gain?: number;
  fadeInDuration?: number;
  fadeInCurve?: FadeCurve;
  fadeOutDuration?: number;
  fadeOutCurve?: FadeCurve;
}

export interface ClipPropertyValidationResult {
  valid: boolean;
  error?: string;
  clip?: ProjectClip;
}

/**
 * Validates and applies user edits from the Clip Properties Panel.
 */
export function validateAndUpdateClipProperties(
  clip: ProjectClip,
  patch: ClipPropertyPatch,
  assetDurationSec: number,
  minDurationSec: number = MIN_CLIP_DURATION_SEC,
): ClipPropertyValidationResult {
  const ratio = getClipTempoRatio(clip);
  const maxSource =
    Number.isFinite(assetDurationSec) && assetDurationSec > 0
      ? roundTimeSec(assetDurationSec)
      : roundTimeSec(clip.offset + clip.duration * ratio);

  const name = patch.name !== undefined ? patch.name.trim() : clip.name;
  if (name.length === 0) {
    return { valid: false, error: 'Clip name cannot be empty.' };
  }

  const timelineStart =
    patch.timelineStart !== undefined ? patch.timelineStart : clip.start;
  if (!Number.isFinite(timelineStart) || timelineStart < 0) {
    return { valid: false, error: 'Start position must be 0 seconds or greater.' };
  }

  const currentBounds = getClipSourceBounds(clip);
  const sourceStart =
    patch.sourceStart !== undefined ? patch.sourceStart : currentBounds.sourceStart;
  const sourceEnd =
    patch.sourceEnd !== undefined ? patch.sourceEnd : currentBounds.sourceEnd;

  if (!Number.isFinite(sourceStart) || sourceStart < 0) {
    return { valid: false, error: 'Source start cannot be negative.' };
  }
  if (!Number.isFinite(sourceEnd) || sourceEnd > maxSource + 1e-3) {
    return {
      valid: false,
      error: `Source end cannot exceed original file duration (${maxSource.toFixed(2)}s).`,
    };
  }
  if (sourceStart >= sourceEnd) {
    return {
      valid: false,
      error: 'Source start must be less than source end.',
    };
  }
  const duration = roundTimeSec((sourceEnd - sourceStart) / ratio);
  if (duration < minDurationSec - 1e-6) {
    return {
      valid: false,
      error: `Clip duration must be at least ${minDurationSec}s.`,
    };
  }

  const gain = patch.gain !== undefined ? patch.gain : clip.gain;
  if (!Number.isFinite(gain) || gain < 0 || gain > 4) {
    return {
      valid: false,
      error: 'Clip volume must be between 0% and 400%.',
    };
  }

  const fadeInDuration =
    patch.fadeInDuration !== undefined ? patch.fadeInDuration : clip.fadeIn.duration;
  const fadeOutDuration =
    patch.fadeOutDuration !== undefined ? patch.fadeOutDuration : clip.fadeOut.duration;

  if (!Number.isFinite(fadeInDuration) || fadeInDuration < 0) {
    return { valid: false, error: 'Fade-in duration cannot be negative.' };
  }
  if (!Number.isFinite(fadeOutDuration) || fadeOutDuration < 0) {
    return { valid: false, error: 'Fade-out duration cannot be negative.' };
  }
  if (fadeInDuration > duration + 1e-3 || fadeOutDuration > duration + 1e-3) {
    return {
      valid: false,
      error: `Fade duration cannot exceed clip duration (${duration.toFixed(2)}s).`,
    };
  }
  if (fadeInDuration + fadeOutDuration > duration + 1e-3) {
    return {
      valid: false,
      error: `Combined fade-in and fade-out cannot exceed clip duration (${duration.toFixed(2)}s).`,
    };
  }

  const fadeInCurve: FadeCurve = patch.fadeInCurve ?? clip.fadeIn.curve;
  const fadeOutCurve: FadeCurve = patch.fadeOutCurve ?? clip.fadeOut.curve;

  const nextClip: ProjectClip = {
    ...clip,
    name,
    trackId: patch.trackId ?? clip.trackId,
    start: roundTimeSec(timelineStart),
    offset: roundTimeSec(sourceStart),
    duration,
    gain: Math.round(gain * 1000) / 1000,
    fadeIn: { curve: fadeInCurve, duration: roundTimeSec(fadeInDuration) },
    fadeOut: { curve: fadeOutCurve, duration: roundTimeSec(fadeOutDuration) },
  };

  return { valid: true, clip: nextClip };
}

export interface ClipTransitionPair {
  id: string;
  trackId: string;
  leadingClip: ProjectClip;
  trailingClip: ProjectClip;
  /** Positive when the two clips overlap (`leadingEnd - trailingStart`). */
  overlapDurationSec: number;
  /** Maximum valid crossfade duration (`min(leading.duration - leading.fadeIn, trailing.duration - trailing.fadeOut)`). */
  maxCrossfadeSec: number;
  /** True when both clips currently have matching fadeOut / fadeIn over their overlap. */
  isCrossfaded: boolean;
  curve: FadeCurve;
}

/**
 * Finds adjacent or overlapping clip pairs on the same track (or across the project)
 * that can be crossfaded.
 */
export function findTrackTransitionPairs(
  project: ProjectRecord,
  trackId?: string,
): ClipTransitionPair[] {
  const pairs: ClipTransitionPair[] = [];
  const tracks = trackId
    ? project.tracks.filter((t) => t.id === trackId)
    : project.tracks;

  for (const track of tracks) {
    const trackClips = Object.values(project.clips)
      .filter((c) => c.trackId === track.id)
      .sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));

    for (let i = 0; i < trackClips.length - 1; i++) {
      const a = trackClips[i]!;
      const b = trackClips[i + 1]!;
      const aEnd = roundTimeSec(a.start + a.duration);
      const overlap = roundTimeSec(Math.max(0, aEnd - b.start));
      const maxA = Math.max(0, a.duration - a.fadeIn.duration);
      const maxB = Math.max(0, b.duration - b.fadeOut.duration);
      const maxCrossfadeSec = roundTimeSec(Math.max(0, Math.min(maxA, maxB)));
      const isCrossfaded =
        overlap > 0.01 &&
        Math.abs(a.fadeOut.duration - overlap) < 0.05 &&
        Math.abs(b.fadeIn.duration - overlap) < 0.05;

      pairs.push({
        id: `${a.id}__${b.id}`,
        trackId: track.id,
        leadingClip: a,
        trailingClip: b,
        overlapDurationSec: overlap,
        maxCrossfadeSec,
        isCrossfaded,
        curve: isCrossfaded ? a.fadeOut.curve : 'equalPower',
      });
    }
  }

  return pairs;
}

export interface ApplyCrossfadeOptions {
  /** Desired crossfade duration in seconds. If omitted, uses existing overlap or 1.0s default. */
  durationSec?: number;
  /** Crossfade curve; defaults to `'equalPower'` so summed power remains constant (no volume dip). */
  curve?: FadeCurve;
  /**
   * When true (default), shifts `trailingClip.start` to `leadingClip.end - durationSec`
   * so the overlap window matches `durationSec` exactly.
   */
  alignOverlap?: boolean;
}

/**
 * Applies a non-destructive crossfade between two clips (`leadingClipId` fading out
 * while `trailingClipId` fades in), defaulting to `'equalPower'` (`sin`/`cos` law)
 * to eliminate mid-transition volume dips or sudden jumps.
 */
export function applyCrossfadeBetweenClips(
  project: ProjectRecord,
  leadingClipId: string,
  trailingClipId: string,
  options?: ApplyCrossfadeOptions,
): {
  project: ProjectRecord;
  crossfadeDurationSec: number;
  curve: FadeCurve;
} | null {
  const rawA = project.clips[leadingClipId];
  const rawB = project.clips[trailingClipId];
  if (!rawA || !rawB || rawA.id === rawB.id) return null;

  // Ensure `leading` is the clip that starts earlier
  const [leading, trailing] =
    rawA.start <= rawB.start ? [rawA, rawB] : [rawB, rawA];

  const leadingEnd = roundTimeSec(leading.start + leading.duration);
  const currentOverlap = roundTimeSec(Math.max(0, leadingEnd - trailing.start));

  const maxLeadingFadeOut = Math.max(
    MIN_CLIP_DURATION_SEC,
    leading.duration - leading.fadeIn.duration,
  );
  const maxTrailingFadeIn = Math.max(
    MIN_CLIP_DURATION_SEC,
    trailing.duration - trailing.fadeOut.duration,
  );
  const maxAllowed = roundTimeSec(Math.min(maxLeadingFadeOut, maxTrailingFadeIn));

  const requested =
    options?.durationSec !== undefined
      ? options.durationSec
      : currentOverlap > 0.05
        ? currentOverlap
        : Math.min(1.5, maxAllowed);

  const crossfadeDurationSec = roundTimeSec(
    Math.max(0, Math.min(maxAllowed, requested)),
  );
  const curve: FadeCurve = options?.curve ?? 'equalPower';
  const alignOverlap = options?.alignOverlap ?? true;

  const nextTrailingStart =
    alignOverlap && crossfadeDurationSec > 0
      ? roundTimeSec(Math.max(0, leadingEnd - crossfadeDurationSec))
      : trailing.start;

  const updatedLeading: ProjectClip = {
    ...leading,
    fadeOut: {
      duration: crossfadeDurationSec,
      curve,
    },
  };

  const updatedTrailing: ProjectClip = {
    ...trailing,
    start: nextTrailingStart,
    fadeIn: {
      duration: crossfadeDurationSec,
      curve,
    },
  };

  return {
    crossfadeDurationSec,
    curve,
    project: {
      ...project,
      clips: {
        ...project.clips,
        [updatedLeading.id]: updatedLeading,
        [updatedTrailing.id]: updatedTrailing,
      },
    },
  };
}

/**
 * Extracts the slice of normalized waveform peaks corresponding to the visible
 * trimmed portion `[sourceStart, sourceEnd]` of an audio asset.
 */
export function sliceWaveformPeaksForClip(
  peaks: readonly number[],
  assetDurationSec: number,
  sourceStartSec: number,
  clipDurationSec: number,
): number[] {
  if (!peaks || peaks.length === 0) return [0.25, 0.5, 0.35, 0.6];
  if (!Number.isFinite(assetDurationSec) || assetDurationSec <= 0) {
    return [...peaks];
  }

  const startRatio = Math.max(0, Math.min(1, sourceStartSec / assetDurationSec));
  const endRatio = Math.max(
    startRatio,
    Math.min(1, (sourceStartSec + clipDurationSec) / assetDurationSec),
  );

  const startIndex = Math.floor(startRatio * peaks.length);
  const endIndex = Math.max(startIndex + 1, Math.ceil(endRatio * peaks.length));
  const sliced = peaks.slice(startIndex, endIndex);
  return sliced.length > 0 ? sliced : [peaks[Math.min(startIndex, peaks.length - 1)] ?? 0.25];
}

/**
 * Aligns a clip's first audible musical beat (using `asset.firstBeatOffsetSec`)
 * to the nearest project beat-grid line.
 */
export function alignClipToBeatInProject(
  project: ProjectRecord,
  clipId: string,
  asset: Pick<AudioAssetRecord, 'detectedBpm' | 'manualBpm' | 'firstBeatOffsetSec'> | undefined,
): ProjectRecord {
  const clip = project.clips[clipId];
  if (!clip) return project;
  const settings = getProjectBeatGrid(project);
  const alignedStart = computeAlignedClipStart(clip, asset, settings);
  if (Math.abs(alignedStart - clip.start) < 1e-4) return project;
  return moveClipInProject(project, clipId, { start: alignedStart });
}

export interface ClipTempoPatch {
  tempoRatio?: number;
  syncToProjectBpm?: boolean;
  preservePitch?: boolean;
}

/**
 * Updates a clip's tempo-matching settings (`tempoRatio`, `syncToProjectBpm`,
 * `preservePitch`), preserving the exact trimmed source region `[offset, sourceEnd]`
 * while recomputing the clip's timeline `duration = sourceSpan / nextRatio` and
 * clamping fades safely.
 */
export function updateClipTempoInProject(
  project: ProjectRecord,
  clipId: string,
  patch: ClipTempoPatch,
  asset: Pick<AudioAssetRecord, 'durationSec' | 'detectedBpm' | 'manualBpm'> | undefined,
): ProjectRecord {
  const clip = project.clips[clipId];
  if (!clip) return project;

  const oldRatio = getClipTempoRatio(clip);
  const projectBpm = getProjectBeatGrid(project).bpm;
  const assetBpm = asset ? getEffectiveAssetBpm(asset) : null;

  const nextSync =
    patch.syncToProjectBpm !== undefined
      ? patch.syncToProjectBpm
      : Boolean(clip.syncToProjectBpm);

  let nextRatio = oldRatio;
  if (patch.syncToProjectBpm === true) {
    nextRatio = assetBpm ? clampTempoRatio(projectBpm / assetBpm) : oldRatio;
  } else if (patch.tempoRatio !== undefined) {
    nextRatio = clampTempoRatio(patch.tempoRatio);
  } else if (patch.syncToProjectBpm === false) {
    // Disabling sync returns to original 1.0x tempo unless a manual ratio was provided
    nextRatio = 1;
  }

  const nextPreservePitch =
    patch.preservePitch !== undefined ? patch.preservePitch : getClipPreservePitch(clip);

  // Preserve the exact source audio span `[clip.offset, sourceEnd]`
  const oldSourceSpan = clip.duration * oldRatio;
  const maxSourceSpan = asset
    ? Math.max(MIN_CLIP_DURATION_SEC, asset.durationSec - clip.offset)
    : oldSourceSpan;
  const sourceSpan = Math.min(maxSourceSpan, Math.max(MIN_CLIP_DURATION_SEC * nextRatio, oldSourceSpan));
  const nextDuration = roundTimeSec(Math.max(MIN_CLIP_DURATION_SEC, sourceSpan / nextRatio));

  const { fadeIn, fadeOut } = clampFadesToDuration(clip.fadeIn, clip.fadeOut, nextDuration);

  const updatedClip: ProjectClip = {
    ...clip,
    tempoRatio: nextRatio,
    syncToProjectBpm: nextSync,
    preservePitch: nextPreservePitch,
    duration: nextDuration,
    fadeIn,
    fadeOut,
  };

  return {
    ...project,
    clips: {
      ...project.clips,
      [clipId]: updatedClip,
    },
  };
}

/**
 * Updates `project.beatGrid` and automatically recalculates `tempoRatio` and
 * `duration` for every clip that has `syncToProjectBpm === true`.
 */
export function updateProjectBeatGridInProject(
  project: ProjectRecord,
  patch: Partial<NonNullable<ProjectRecord['beatGrid']>>,
  assetsById: ReadonlyMap<
    string,
    Pick<AudioAssetRecord, 'durationSec' | 'detectedBpm' | 'manualBpm'>
  >,
): ProjectRecord {
  const current = getProjectBeatGrid(project);
  const nextGrid = {
    ...current,
    ...patch,
    bpm:
      patch.bpm !== undefined && Number.isFinite(patch.bpm)
        ? Math.max(40, Math.min(240, Math.round(patch.bpm * 10) / 10))
        : current.bpm,
    beatsPerBar:
      patch.beatsPerBar !== undefined && Number.isFinite(patch.beatsPerBar)
        ? Math.max(2, Math.min(12, Math.round(patch.beatsPerBar)))
        : current.beatsPerBar,
  };

  let nextProject: ProjectRecord = {
    ...project,
    beatGrid: nextGrid,
  };

  // If BPM changed, re-sync all clips with `syncToProjectBpm === true`
  if (Math.abs(nextGrid.bpm - current.bpm) > 1e-4) {
    for (const clip of Object.values(nextProject.clips)) {
      if (!clip.syncToProjectBpm) continue;
      const asset = assetsById.get(clip.assetId);
      nextProject = updateClipTempoInProject(
        nextProject,
        clip.id,
        { syncToProjectBpm: true },
        asset,
      );
    }
  }

  return nextProject;
}
