import type {
  AudioAssetRecord,
  EditorMode,
  FadeCurve,
  ProjectClip,
  ProjectRecord,
  ProjectTrack,
} from '@/types/project';
import {
  addClipFromAsset,
  applyCrossfadeBetweenClips,
  clampFadesToDuration,
  MIN_CLIP_DURATION_SEC,
  roundTimeSec,
} from './timelineEditing';
import { getClipTempoRatio } from './beatGrid';

export interface SimpleModeSummary {
  mainTrack: ProjectTrack | null;
  /** Clips on the main track sorted in sequential playback order. */
  sequenceClips: ProjectClip[];
  /** Number of additional Studio Mode tracks beyond the main track. */
  extraTrackCount: number;
  /** Number of clips sitting on non-main Studio Mode tracks. */
  extraTrackClipCount: number;
  /** Total number of enabled audio effects across tracks and master bus. */
  activeEffectsCount: number;
}

/**
 * Returns the main track that Simple Mode focuses on (`project.simple.mainTrackId`
 * falling back to the first track).
 */
export function getSimpleMainTrack(project: ProjectRecord): ProjectTrack | null {
  const mainId = project.simple?.mainTrackId;
  return project.tracks.find((t) => t.id === mainId) ?? project.tracks[0] ?? null;
}

/**
 * Projects the shared `ProjectRecord` into Simple Mode's sequential song strip
 * while also reporting Studio-only layers/effects that remain active and preserved.
 */
export function getSimpleModeSummary(project: ProjectRecord): SimpleModeSummary {
  const mainTrack = getSimpleMainTrack(project);
  const mainTrackId = mainTrack?.id ?? '';

  const allClips = Object.values(project.clips);
  const sequenceClips = allClips
    .filter((c) => c.trackId === mainTrackId)
    .sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));

  const extraTrackCount = Math.max(0, project.tracks.length - 1);
  const extraTrackClipCount = allClips.filter((c) => c.trackId !== mainTrackId).length;

  let activeEffectsCount = 0;
  for (const fx of project.master.effects ?? []) {
    if (fx.enabled) activeEffectsCount++;
  }
  for (const track of project.tracks) {
    for (const fx of track.effects ?? []) {
      if (fx.enabled) activeEffectsCount++;
    }
  }

  return {
    mainTrack,
    sequenceClips,
    extraTrackCount,
    extraTrackClipCount,
    activeEffectsCount,
  };
}

/**
 * Switches `project.editorMode` without altering any tracks, clips, fades,
 * volumes, pan, or effects.
 */
export function switchProjectEditorMode(
  project: ProjectRecord,
  mode: EditorMode,
): ProjectRecord {
  if (project.editorMode === mode) return project;
  return {
    ...project,
    editorMode: mode,
  };
}

/**
 * Appends an audio asset as a new song clip at the end of Simple Mode's main track.
 */
export function appendSongToSimpleMix(
  project: ProjectRecord,
  asset: Pick<
    AudioAssetRecord,
    'id' | 'fileName' | 'durationSec' | 'detectedBpm' | 'manualBpm'
  >,
): { project: ProjectRecord; clip: ProjectClip } | null {
  const mainTrack = getSimpleMainTrack(project);
  if (!mainTrack) return null;

  const { sequenceClips } = getSimpleModeSummary(project);
  const nextStart = sequenceClips.reduce(
    (maxEnd, clip) => Math.max(maxEnd, clip.start + clip.duration),
    0,
  );

  return addClipFromAsset(project, mainTrack.id, asset, {
    timelineStart: roundTimeSec(nextStart),
  });
}

/**
 * Reflows the start times of an ordered list of main-track clips so they play
 * sequentially in their new order, preserving any existing crossfade overlap
 * between adjacent clips while leaving all non-main Studio tracks untouched.
 */
function reflowMainTrackSequence(
  project: ProjectRecord,
  orderedMainClips: ProjectClip[],
): ProjectRecord {
  const nextClips: Record<string, ProjectClip> = { ...project.clips };
  let cursorSec = 0;

  for (let i = 0; i < orderedMainClips.length; i++) {
    const clip = orderedMainClips[i]!;
    let startSec = cursorSec;

    if (i > 0) {
      const prev = nextClips[orderedMainClips[i - 1]!.id]!;
      // Preserve an existing crossfade overlap if both adjacent clips have matching non-zero crossfades
      const sharedOverlap = Math.min(prev.fadeOut.duration, clip.fadeIn.duration);
      const maxOverlap = Math.min(
        Math.max(0, prev.duration - MIN_CLIP_DURATION_SEC),
        Math.max(0, clip.duration - MIN_CLIP_DURATION_SEC),
      );
      const overlap =
        sharedOverlap > 0.05 &&
        Math.abs(prev.fadeOut.duration - clip.fadeIn.duration) < 0.05
          ? Math.min(sharedOverlap, maxOverlap)
          : 0;
      startSec = roundTimeSec(Math.max(0, cursorSec - overlap));
    }

    const updated: ProjectClip = {
      ...clip,
      start: roundTimeSec(startSec),
    };
    nextClips[updated.id] = updated;
    cursorSec = roundTimeSec(updated.start + updated.duration);
  }

  return {
    ...project,
    clips: nextClips,
  };
}

/**
 * Rearranges a song clip in Simple Mode to a new 0-based index (`targetIndex`)
 * on the main track, recomputing sequential start times while preserving trim
 * offsets, volume, fades, and all other Studio Mode tracks/effects.
 */
export function reorderSimpleModeClip(
  project: ProjectRecord,
  clipId: string,
  targetIndex: number,
): ProjectRecord {
  const { sequenceClips } = getSimpleModeSummary(project);
  const currentIndex = sequenceClips.findIndex((c) => c.id === clipId);
  if (currentIndex === -1) return project;

  const clampedTarget = Math.max(0, Math.min(sequenceClips.length - 1, targetIndex));
  if (clampedTarget === currentIndex) return project;

  const reordered = [...sequenceClips];
  const [moved] = reordered.splice(currentIndex, 1);
  if (!moved) return project;
  reordered.splice(clampedTarget, 0, moved);

  return reflowMainTrackSequence(project, reordered);
}

/**
 * Sets or removes a smooth crossfade between two adjacent clips in Simple Mode,
 * reflowing any subsequent main-track clips by the exact shift delta so clips
 * never unexpectedly collide or drift apart.
 */
export function setSimpleModeCrossfade(
  project: ProjectRecord,
  leadingClipId: string,
  trailingClipId: string,
  durationSec: number,
  curve: FadeCurve = 'equalPower',
): ProjectRecord {
  const { sequenceClips } = getSimpleModeSummary(project);
  const leadIdx = sequenceClips.findIndex((c) => c.id === leadingClipId);
  const trailIdx = sequenceClips.findIndex((c) => c.id === trailingClipId);
  if (leadIdx === -1 || trailIdx === -1 || trailIdx !== leadIdx + 1) {
    return project;
  }

  const leading = sequenceClips[leadIdx]!;
  const trailing = sequenceClips[trailIdx]!;
  const oldTrailingStart = trailing.start;

  if (durationSec <= 0.01) {
    // Remove crossfade and place trailing clip flush after leading clip
    const nextTrailingStart = roundTimeSec(leading.start + leading.duration);
    const delta = roundTimeSec(nextTrailingStart - oldTrailingStart);
    const nextClips: Record<string, ProjectClip> = {
      ...project.clips,
      [leading.id]: {
        ...leading,
        fadeOut: { ...leading.fadeOut, duration: 0 },
      },
      [trailing.id]: {
        ...trailing,
        start: nextTrailingStart,
        fadeIn: { ...trailing.fadeIn, duration: 0 },
      },
    };
    // Shift downstream clips on the main track by the same delta
    for (let i = trailIdx + 1; i < sequenceClips.length; i++) {
      const c = sequenceClips[i]!;
      nextClips[c.id] = {
        ...c,
        start: roundTimeSec(Math.max(0, c.start + delta)),
      };
    }
    return {
      ...project,
      clips: nextClips,
    };
  }

  const applied = applyCrossfadeBetweenClips(project, leading.id, trailing.id, {
    durationSec,
    curve,
    alignOverlap: true,
  });
  if (!applied) return project;

  const newTrailingStart = applied.project.clips[trailing.id]!.start;
  const delta = roundTimeSec(newTrailingStart - oldTrailingStart);
  if (Math.abs(delta) < 1e-4) {
    return applied.project;
  }

  const nextClips: Record<string, ProjectClip> = { ...applied.project.clips };
  for (let i = trailIdx + 1; i < sequenceClips.length; i++) {
    const c = sequenceClips[i]!;
    nextClips[c.id] = {
      ...c,
      start: roundTimeSec(Math.max(0, c.start + delta)),
    };
  }
  return {
    ...applied.project,
    clips: nextClips,
  };
}

/**
 * Updates a clip's volume or fade-in/fade-out directly from Simple Mode sliders
 * with automatic safe clamping.
 */
export function updateSimpleClipControls(
  project: ProjectRecord,
  clipId: string,
  patch: {
    gain?: number;
    fadeInSec?: number;
    fadeOutSec?: number;
    sourceStart?: number;
    sourceEnd?: number;
  },
  assetDurationSec: number,
): ProjectRecord {
  const existing = project.clips[clipId];
  if (!existing) return project;

  const ratio = getClipTempoRatio(existing);
  const maxSource =
    Number.isFinite(assetDurationSec) && assetDurationSec > 0
      ? roundTimeSec(assetDurationSec)
      : roundTimeSec(existing.offset + existing.duration * ratio);

  const nextOffset =
    patch.sourceStart !== undefined
      ? roundTimeSec(
          Math.max(0, Math.min(maxSource - MIN_CLIP_DURATION_SEC, patch.sourceStart)),
        )
      : existing.offset;

  const currentSourceEnd = roundTimeSec(existing.offset + existing.duration * ratio);
  const targetSourceEnd =
    patch.sourceEnd !== undefined
      ? roundTimeSec(
          Math.max(nextOffset + MIN_CLIP_DURATION_SEC, Math.min(maxSource, patch.sourceEnd)),
        )
      : Math.max(nextOffset + MIN_CLIP_DURATION_SEC, currentSourceEnd);

  const nextDuration = roundTimeSec(Math.max(MIN_CLIP_DURATION_SEC, (targetSourceEnd - nextOffset) / ratio));
  const nextGain =
    patch.gain !== undefined
      ? Math.round(Math.max(0, Math.min(2, patch.gain)) * 1000) / 1000
      : existing.gain;

  const { fadeIn, fadeOut } = clampFadesToDuration(
    {
      ...existing.fadeIn,
      duration: patch.fadeInSec !== undefined ? patch.fadeInSec : existing.fadeIn.duration,
    },
    {
      ...existing.fadeOut,
      duration: patch.fadeOutSec !== undefined ? patch.fadeOutSec : existing.fadeOut.duration,
    },
    nextDuration,
  );

  const updated: ProjectClip = {
    ...existing,
    offset: nextOffset,
    duration: nextDuration,
    gain: nextGain,
    fadeIn,
    fadeOut,
  };

  return {
    ...project,
    clips: {
      ...project.clips,
      [clipId]: updated,
    },
  };
}
