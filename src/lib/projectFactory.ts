import { createId } from '@/lib/id';
import type {
  EditorMode,
  NewProjectInput,
  ProjectAccent,
  ProjectClip,
  ProjectRecord,
  ProjectSummary,
  ProjectTrack,
} from '@/types/project';
import { CURRENT_PROJECT_SCHEMA_VERSION } from '@/types/project';
import { DEFAULT_BEAT_GRID_SETTINGS, normalizeBeatGridSettings } from '@/lib/beatGrid';

const DEFAULT_TRACK_COLORS: Record<ProjectAccent, string> = {
  violet: '#a78bfa',
  blue: '#60a5fa',
  cyan: '#22d3ee',
  purple: '#e879f9',
  indigo: '#818cf8',
};

/**
 * Computes total duration of a project from its clips.
 * Returns 0 when the project has no clips.
 */
export function computeProjectDurationSec(clips: Record<string, ProjectClip>): number {
  let maxEnd = 0;
  for (const clip of Object.values(clips)) {
    const end = Math.max(0, clip.start + clip.duration);
    if (end > maxEnd) maxEnd = end;
  }
  return maxEnd;
}

/**
 * Creates a default main track for a newly created project.
 */
export function createDefaultMainTrack(accent: ProjectAccent = 'violet', id = createId('trk')): ProjectTrack {
  return {
    id,
    name: 'Main Mix',
    color: DEFAULT_TRACK_COLORS[accent] ?? '#a78bfa',
    volume: 1,
    pan: 0,
    mute: false,
    solo: false,
    effects: [],
  };
}

/**
 * Builds a complete, valid `ProjectRecord` ready to be stored in IndexedDB.
 */
export function createProjectRecord(
  input: NewProjectInput,
  options?: { id?: string; now?: number; waveSeed?: number },
): ProjectRecord {
  const now = options?.now ?? Date.now();
  const accent: ProjectAccent = input.accent ?? 'violet';
  const mainTrack = createDefaultMainTrack(accent);

  return {
    id: options?.id ?? createId('prj'),
    name: input.name.trim(),
    schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
    createdAt: now,
    updatedAt: now,
    sampleRate: 44100,
    accent,
    waveSeed: options?.waveSeed ?? Math.floor(Math.random() * 10_000) + 1,
    editorMode: input.editorMode ?? 'simple',
    tracks: [mainTrack],
    clips: {},
    master: {
      volume: 1,
      effects: [],
    },
    simple: {
      mainTrackId: mainTrack.id,
    },
    beatGrid: { ...DEFAULT_BEAT_GRID_SETTINGS },
  };
}

/**
 * Converts a persistent `ProjectRecord` into a dashboard `ProjectSummary`.
 */
export function toProjectSummary(record: ProjectRecord): ProjectSummary {
  const clipsMap = record.clips ?? {};
  const tracksList = Array.isArray(record.tracks) ? record.tracks : [];
  return {
    id: record.id,
    name: record.name,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    durationSec: computeProjectDurationSec(clipsMap),
    trackCount: Math.max(1, tracksList.length),
    clipCount: Object.keys(clipsMap).length,
    accent: record.accent ?? 'violet',
    waveSeed: record.waveSeed ?? 17,
    isSample: false,
  };
}

/**
 * Normalizes a project record loaded from storage to ensure all required
 * tracks/clips structures exist even if saved by an older schema.
 */
export function normalizeProjectRecord(record: ProjectRecord): ProjectRecord {
  const accent: ProjectAccent = record.accent ?? 'violet';
  const tracks = Array.isArray(record.tracks) && record.tracks.length > 0
    ? record.tracks
    : [createDefaultMainTrack(accent)];
  const mainTrackId =
    record.simple?.mainTrackId && tracks.some((t) => t.id === record.simple.mainTrackId)
      ? record.simple.mainTrackId
      : tracks[0]!.id;

  const editorMode: EditorMode =
    record.editorMode === 'studio' || record.editorMode === 'simple'
      ? record.editorMode
      : 'simple';

  return {
    ...record,
    schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
    sampleRate: record.sampleRate ?? 44100,
    accent,
    waveSeed: typeof record.waveSeed === 'number' ? record.waveSeed : 17,
    editorMode,
    tracks,
    clips: record.clips && typeof record.clips === 'object' ? record.clips : {},
    master: record.master ?? { volume: 1, effects: [] },
    simple: { mainTrackId },
    beatGrid: normalizeBeatGridSettings(record.beatGrid),
  };
}
