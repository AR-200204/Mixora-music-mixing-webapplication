import type {
  AudioAssetRecord,
  BeatGridDivision,
  ProjectBeatGridSettings,
  ProjectClip,
  ProjectRecord,
} from '@/types/project';
import { clampBpm, getEffectiveAssetBpm } from '@/audio/bpmDetector';
import { roundTimeSec } from '@/lib/timelineEditing';

/** Safe musical tempo-stretching bounds (0.75× to 1.25×). */
export const MIN_TEMPO_RATIO = 0.75;
export const MAX_TEMPO_RATIO = 1.25;

export const DEFAULT_PROJECT_BPM = 120;
export const DEFAULT_BEATS_PER_BAR = 4;

export const DEFAULT_BEAT_GRID_SETTINGS: ProjectBeatGridSettings = {
  bpm: DEFAULT_PROJECT_BPM,
  beatsPerBar: DEFAULT_BEATS_PER_BAR,
  showGrid: true,
  snapEnabled: false,
  snapDivision: 'beat',
};

export const VALID_SNAP_DIVISIONS: readonly BeatGridDivision[] = [
  'bar',
  'beat',
  'half-beat',
  'quarter-beat',
];

/**
 * Returns a normalized `ProjectBeatGridSettings` with safe backward-compatible
 * defaults for projects created before M8.2.
 */
export function normalizeBeatGridSettings(
  raw?: Partial<ProjectBeatGridSettings> | null,
): ProjectBeatGridSettings {
  const bpm =
    typeof raw?.bpm === 'number' && Number.isFinite(raw.bpm)
      ? clampBpm(raw.bpm)
      : DEFAULT_BEAT_GRID_SETTINGS.bpm;
  const beatsPerBar =
    typeof raw?.beatsPerBar === 'number' && Number.isFinite(raw.beatsPerBar)
      ? Math.max(2, Math.min(12, Math.round(raw.beatsPerBar)))
      : DEFAULT_BEAT_GRID_SETTINGS.beatsPerBar;
  const showGrid =
    typeof raw?.showGrid === 'boolean' ? raw.showGrid : DEFAULT_BEAT_GRID_SETTINGS.showGrid;
  const snapEnabled =
    typeof raw?.snapEnabled === 'boolean'
      ? raw.snapEnabled
      : DEFAULT_BEAT_GRID_SETTINGS.snapEnabled;
  const snapDivision: BeatGridDivision =
    raw?.snapDivision && VALID_SNAP_DIVISIONS.includes(raw.snapDivision)
      ? raw.snapDivision
      : DEFAULT_BEAT_GRID_SETTINGS.snapDivision;

  return {
    bpm,
    beatsPerBar,
    showGrid,
    snapEnabled,
    snapDivision,
  };
}

export function getProjectBeatGrid(
  project: Pick<ProjectRecord, 'beatGrid'> | null | undefined,
): ProjectBeatGridSettings {
  return normalizeBeatGridSettings(project?.beatGrid);
}

/** Clamps a clip tempo ratio to the safe musical range `[0.75, 1.25]`. */
export function clampTempoRatio(ratio: number): number {
  if (!Number.isFinite(ratio) || ratio <= 0) return 1;
  const clamped = Math.max(MIN_TEMPO_RATIO, Math.min(MAX_TEMPO_RATIO, ratio));
  return Math.round(clamped * 10000) / 10000;
}

/** Returns the effective tempo ratio of a clip (default `1.0`). */
export function getClipTempoRatio(
  clip: Pick<ProjectClip, 'tempoRatio'> | null | undefined,
): number {
  if (!clip || typeof clip.tempoRatio !== 'number' || !Number.isFinite(clip.tempoRatio)) {
    return 1;
  }
  return clampTempoRatio(clip.tempoRatio);
}

/** Returns whether a clip preserves musical pitch during tempo stretching (default `true`). */
export function getClipPreservePitch(
  clip: Pick<ProjectClip, 'preservePitch'> | null | undefined,
): boolean {
  return clip?.preservePitch !== false;
}

/** Returns true if a clip requires non-unity tempo adjustment. */
export function isClipTempoStretched(
  clip: Pick<ProjectClip, 'tempoRatio'> | null | undefined,
): boolean {
  return Math.abs(getClipTempoRatio(clip) - 1) > 1e-4;
}

/** Duration of a single beat in seconds at `bpm`. */
export function secondsPerBeat(bpm: number): number {
  return 60 / clampBpm(bpm);
}

/** Converts a number of musical beats into seconds at `bpm`. */
export function beatsToSeconds(beats: number, bpm: number): number {
  if (!Number.isFinite(beats)) return 0;
  return roundTimeSec(beats * secondsPerBeat(bpm));
}

/** Converts a duration in seconds into musical beats at `bpm`. */
export function secondsToBeats(seconds: number, bpm: number): number {
  if (!Number.isFinite(seconds)) return 0;
  return seconds / secondsPerBeat(bpm);
}

/** Grid step size in seconds for a given snapping division. */
export function getSnapStepSeconds(
  bpm: number,
  beatsPerBar: number,
  division: BeatGridDivision,
): number {
  const beatSec = secondsPerBeat(bpm);
  switch (division) {
    case 'bar':
      return beatSec * Math.max(1, Math.round(beatsPerBar));
    case 'half-beat':
      return beatSec / 2;
    case 'quarter-beat':
      return beatSec / 4;
    case 'beat':
    default:
      return beatSec;
  }
}

export type BeatGridLineKind = 'bar' | 'beat' | 'subdivision';

export interface BeatGridLine {
  timeSec: number;
  kind: BeatGridLineKind;
  /** 1-based bar number (present for bar lines). */
  barNumber?: number;
  /** 1-based beat index within the bar (present for bar and beat lines). */
  beatInBar?: number;
}

export interface GenerateBeatGridOptions {
  durationSec: number;
  bpm: number;
  beatsPerBar: number;
  /** Current timeline zoom in pixels per second (adapts visual density for performance). */
  pxPerSec: number;
}

/**
 * Generates visual beat grid lines for the Studio timeline, automatically
 * adapting density according to zoom (`pxPerSec`) so long mixes render smoothly
 * without thousands of overlapping DOM nodes.
 */
export function generateBeatGridLines(options: GenerateBeatGridOptions): BeatGridLine[] {
  const durationSec = Math.max(0, options.durationSec);
  const bpm = clampBpm(options.bpm);
  const beatsPerBar = Math.max(2, Math.min(12, Math.round(options.beatsPerBar)));
  const pxPerSec = Math.max(1, options.pxPerSec);

  if (durationSec <= 0) return [];

  const beatSec = secondsPerBeat(bpm);
  const beatPx = beatSec * pxPerSec;
  const barSec = beatSec * beatsPerBar;
  const barPx = barSec * pxPerSec;

  // Choose grid resolution based on pixel spacing
  let subdivisionsPerBeat = 0; // 0 = no beat lines (bars only), 1 = beats, 2 = half-beats, 4 = quarter-beats
  let barStride = 1;

  if (beatPx >= 110) {
    subdivisionsPerBeat = 4;
  } else if (beatPx >= 56) {
    subdivisionsPerBeat = 2;
  } else if (beatPx >= 18) {
    subdivisionsPerBeat = 1;
  } else {
    subdivisionsPerBeat = 0;
    if (barPx < 24) barStride = 4;
    else if (barPx < 48) barStride = 2;
  }

  const lines: BeatGridLine[] = [];

  if (subdivisionsPerBeat === 0) {
    const totalBars = Math.floor(durationSec / barSec);
    for (let bar = 0; bar <= totalBars; bar += barStride) {
      lines.push({
        timeSec: roundTimeSec(bar * barSec),
        kind: 'bar',
        barNumber: bar + 1,
        beatInBar: 1,
      });
    }
    return lines;
  }

  const stepSec = beatSec / subdivisionsPerBeat;
  const totalSteps = Math.floor((durationSec + 1e-6) / stepSec);
  const stepsPerBar = beatsPerBar * subdivisionsPerBeat;

  for (let step = 0; step <= totalSteps; step++) {
    const timeSec = roundTimeSec(step * stepSec);
    if (timeSec > durationSec + 1e-4) break;

    if (step % stepsPerBar === 0) {
      lines.push({
        timeSec,
        kind: 'bar',
        barNumber: Math.floor(step / stepsPerBar) + 1,
        beatInBar: 1,
      });
    } else if (step % subdivisionsPerBeat === 0) {
      const beatIndex = Math.floor(step / subdivisionsPerBeat);
      lines.push({
        timeSec,
        kind: 'beat',
        barNumber: Math.floor(beatIndex / beatsPerBar) + 1,
        beatInBar: (beatIndex % beatsPerBar) + 1,
      });
    } else {
      lines.push({
        timeSec,
        kind: 'subdivision',
      });
    }
  }

  return lines;
}

/**
 * Snaps a timeline timestamp (seconds) to the nearest beat-grid boundary.
 * Returns the original (clamped >= 0) time if snapping is disabled or bypassed (e.g. Alt held).
 */
export function snapTimeToBeatGrid(
  timeSec: number,
  settings: ProjectBeatGridSettings,
  options?: { bypass?: boolean; forceEnable?: boolean },
): number {
  const safeTime = Math.max(0, Number.isFinite(timeSec) ? timeSec : 0);
  if (options?.bypass || (!settings.snapEnabled && !options?.forceEnable)) {
    return roundTimeSec(safeTime);
  }
  const stepSec = getSnapStepSeconds(settings.bpm, settings.beatsPerBar, settings.snapDivision);
  if (stepSec <= 0) return roundTimeSec(safeTime);
  const snapped = Math.round(safeTime / stepSec) * stepSec;
  return roundTimeSec(Math.max(0, snapped));
}

/**
 * Computes a new `clip.start` so the clip's first audible musical beat
 * (derived from `asset.firstBeatOffsetSec`, `clip.offset`, and `clip.tempoRatio`)
 * lands precisely on the nearest project beat-grid line.
 */
export function computeAlignedClipStart(
  clip: Pick<ProjectClip, 'start' | 'offset' | 'tempoRatio'>,
  asset: Pick<AudioAssetRecord, 'detectedBpm' | 'manualBpm' | 'firstBeatOffsetSec'> | undefined,
  settings: ProjectBeatGridSettings,
): number {
  const ratio = getClipTempoRatio(clip);
  const firstBeatSec =
    typeof asset?.firstBeatOffsetSec === 'number' &&
    Number.isFinite(asset.firstBeatOffsetSec) &&
    asset.firstBeatOffsetSec >= 0
      ? asset.firstBeatOffsetSec
      : 0;

  const assetBpm = asset ? getEffectiveAssetBpm(asset) : null;
  const sourceBeatPeriod = assetBpm
    ? secondsPerBeat(assetBpm)
    : secondsPerBeat(settings.bpm) * ratio;

  // Find the first beat in source audio at or after `clip.offset`
  let firstVisibleSourceBeat = firstBeatSec;
  if (clip.offset > firstBeatSec + 1e-4 && sourceBeatPeriod > 0) {
    const beatsSkipped = Math.ceil((clip.offset - firstBeatSec - 1e-4) / sourceBeatPeriod);
    firstVisibleSourceBeat = firstBeatSec + Math.max(0, beatsSkipped) * sourceBeatPeriod;
  }

  // Convert local offset from source seconds to timeline seconds
  const localBeatOffsetSec = Math.max(0, (firstVisibleSourceBeat - clip.offset) / ratio);
  const currentBeatTimelineSec = clip.start + localBeatOffsetSec;

  // Snap that beat to the project beat grid (at least beat resolution)
  const stepSec = getSnapStepSeconds(
    settings.bpm,
    settings.beatsPerBar,
    settings.snapDivision === 'bar' ? 'bar' : 'beat',
  );
  let targetBeatTimelineSec = Math.round(currentBeatTimelineSec / stepSec) * stepSec;
  let alignedStart = targetBeatTimelineSec - localBeatOffsetSec;

  // Never push clip start before 0.0s; advance by one grid step if needed
  while (alignedStart < -1e-4) {
    targetBeatTimelineSec += stepSec;
    alignedStart = targetBeatTimelineSec - localBeatOffsetSec;
  }

  return roundTimeSec(Math.max(0, alignedStart));
}

export type BpmCompatibilityStatus = 'exact' | 'good' | 'large-diff' | 'unknown';

export interface BpmCompatibilityAssessment {
  status: BpmCompatibilityStatus;
  /** Raw target ratio (`projectBpm / assetBpm`), unclamped. */
  rawRatio: number;
  /** Safe clamped ratio (`[0.75, 1.25]`). */
  clampedRatio: number;
  /** Absolute percentage difference from project BPM. */
  percentDiff: number;
  /** True when `rawRatio` is inside the safe `[0.75, 1.25]` stretching bounds. */
  withinSafeRange: boolean;
  /** Beginner-friendly label. */
  label: string;
}

/**
 * Evaluates how compatible a song's BPM is with the current Project BPM.
 */
export function assessBpmCompatibility(
  assetBpm: number | null | undefined,
  projectBpm: number,
): BpmCompatibilityAssessment {
  if (typeof assetBpm !== 'number' || !Number.isFinite(assetBpm) || assetBpm <= 0) {
    return {
      status: 'unknown',
      rawRatio: 1,
      clampedRatio: 1,
      percentDiff: 0,
      withinSafeRange: true,
      label: 'BPM Unknown',
    };
  }

  const targetBpm = clampBpm(projectBpm);
  const rawRatio = targetBpm / assetBpm;
  const clampedRatio = clampTempoRatio(rawRatio);
  const percentDiff = Math.round(Math.abs(rawRatio - 1) * 1000) / 10;
  const withinSafeRange =
    rawRatio >= MIN_TEMPO_RATIO - 1e-4 && rawRatio <= MAX_TEMPO_RATIO + 1e-4;

  if (percentDiff <= 1.0) {
    return {
      status: 'exact',
      rawRatio,
      clampedRatio,
      percentDiff,
      withinSafeRange,
      label: 'Exact Match',
    };
  }

  if (percentDiff <= 12.0 && withinSafeRange) {
    return {
      status: 'good',
      rawRatio,
      clampedRatio,
      percentDiff,
      withinSafeRange,
      label: 'Good Match',
    };
  }

  return {
    status: 'large-diff',
    rawRatio,
    clampedRatio,
    percentDiff,
    withinSafeRange,
    label: 'Large BPM Difference',
  };
}

/**
 * Computes Tap Tempo BPM from a sequence of tap timestamps (ms).
 * Ignores intervals longer than 2 seconds (resets the tap streak).
 */
export function computeTapTempo(tapTimestampsMs: readonly number[]): number | null {
  if (tapTimestampsMs.length < 2) return null;
  const recentIntervals: number[] = [];
  for (let i = tapTimestampsMs.length - 1; i > 0; i--) {
    const dt = tapTimestampsMs[i]! - tapTimestampsMs[i - 1]!;
    if (dt > 2000 || dt < 150) break;
    recentIntervals.push(dt);
    if (recentIntervals.length >= 6) break;
  }
  if (recentIntervals.length === 0) return null;
  const avgMs = recentIntervals.reduce((sum, v) => sum + v, 0) / recentIntervals.length;
  return clampBpm(60000 / avgMs);
}

/**
 * Automatically adopts the first song's effective BPM as the Project BPM when
 * adding a clip to an empty project. Does NOT overwrite Project BPM if the
 * project already has clips.
 */
export function adoptProjectBpmIfEmpty(
  project: ProjectRecord,
  asset: Pick<AudioAssetRecord, 'detectedBpm' | 'manualBpm'>,
): { project: ProjectRecord; adoptedBpm: number | null } {
  const hasExistingClips = Object.keys(project.clips).length > 0;
  const currentGrid = getProjectBeatGrid(project);
  if (hasExistingClips) {
    return {
      project: project.beatGrid ? project : { ...project, beatGrid: currentGrid },
      adoptedBpm: null,
    };
  }
  const assetBpm = getEffectiveAssetBpm(asset);
  if (assetBpm === null) {
    return {
      project: project.beatGrid ? project : { ...project, beatGrid: currentGrid },
      adoptedBpm: null,
    };
  }
  const nextBpm = clampBpm(assetBpm);
  return {
    adoptedBpm: nextBpm,
    project: {
      ...project,
      beatGrid: {
        ...currentGrid,
        bpm: nextBpm,
      },
    },
  };
}

/**
 * Beat-based crossfade presets (2 beats, 4 beats, 8 beats) converted to seconds
 * at the active project BPM.
 */
export const BEAT_CROSSFADE_PRESETS = [2, 4, 8] as const;

export function getBeatCrossfadePresets(bpm: number): Array<{
  beats: number;
  durationSec: number;
  label: string;
}> {
  return BEAT_CROSSFADE_PRESETS.map((beats) => {
    const durationSec = beatsToSeconds(beats, bpm);
    return {
      beats,
      durationSec,
      label: `${beats} beats`,
    };
  });
}
