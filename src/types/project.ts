/**
 * Mixora Domain Types & Persistent Project Model (Milestones M1–M2).
 *
 * Designed to support both Simple Mode and Studio Mode without lossy conversions,
 * and stored persistently in IndexedDB via Dexie.js.
 */

export type ProjectAccent = 'violet' | 'blue' | 'cyan' | 'purple' | 'indigo';

export type Seconds = number;

export type FadeCurve = 'linear' | 'equalPower' | 'exponential';

export interface FadeSpec {
  duration: Seconds;
  curve: FadeCurve;
}

export type EffectSpec =
  | {
      id: string;
      type: 'eq';
      enabled: boolean;
      params: { low: number; mid: number; midFreq: number; high: number };
    }
  | {
      id: string;
      type: 'reverb';
      enabled: boolean;
      params: { mix: number; decay: number; preDelay: number };
    }
  | {
      id: string;
      type: 'delay';
      enabled: boolean;
      params: { time: number; feedback: number; mix: number };
    };

/**
 * A single audio clip placed on a track.
 * Prepares the schema for Simple & Studio timeline editing in upcoming milestones.
 */
export interface ProjectClip {
  id: string;
  trackId: string;
  assetId: string;
  name: string;
  /** Timeline start time in seconds. */
  start: Seconds;
  /** Offset into the source audio asset in seconds (trim-left). */
  offset: Seconds;
  /** Active duration on the timeline in seconds (trim-right). */
  duration: Seconds;
  /** Linear gain multiplier (1 = 0 dB). */
  gain: number;
  fadeIn: FadeSpec;
  fadeOut: FadeSpec;
}

/**
 * A single audio track in a project.
 */
export interface ProjectTrack {
  id: string;
  name: string;
  color: string;
  /** Linear gain multiplier (1 = 0 dB). */
  volume: number;
  /** Stereo pan (-1 left .. 0 center .. +1 right). */
  pan: number;
  mute: boolean;
  solo: boolean;
  effects: EffectSpec[];
}

export type SupportedAudioFormat = 'MP3' | 'WAV';

/**
 * Metadata and persistent audio payload for an imported audio asset belonging
 * to a project. Stored in the `audioAssets` IndexedDB table.
 */
export interface AudioAssetRecord {
  id: string;
  projectId: string;
  fileName: string;
  mimeType: string;
  format: SupportedAudioFormat;
  durationSec: Seconds;
  sampleRate: number;
  channels: number;
  byteSize: number;
  createdAt: number;
  /** Content fingerprint (`sha256` or fallback signature) to prevent accidental duplicate imports. */
  fingerprint: string;
  /** Downsampled real waveform peak amplitudes (normalized 0..1) extracted from decoded PCM. */
  peaks: number[];
  /** Original uploaded audio file Blob stored in IndexedDB. */
  blob?: Blob;
}

export const CURRENT_PROJECT_SCHEMA_VERSION = 1;

/**
 * Full persistent project record stored in the `projects` IndexedDB table.
 */
export interface ProjectRecord {
  id: string;
  name: string;
  schemaVersion: number;
  createdAt: number;
  updatedAt: number;
  sampleRate: 44100 | 48000;
  accent: ProjectAccent;
  waveSeed: number;
  tracks: ProjectTrack[];
  clips: Record<string, ProjectClip>;
  master: {
    volume: number;
    effects: EffectSpec[];
  };
  simple: {
    mainTrackId: string;
  };
}

/**
 * Lightweight summary projection used by dashboard cards and lists.
 */
export interface ProjectSummary {
  id: string;
  name: string;
  /** Epoch milliseconds. */
  createdAt: number;
  /** Epoch milliseconds. */
  updatedAt: number;
  /** Total mix length in seconds (0 for a brand-new, empty project). */
  durationSec: number;
  trackCount: number;
  clipCount: number;
  accent: ProjectAccent;
  /** Seed used to draw the decorative waveform thumbnail. */
  waveSeed: number;
  /** Sample projects are read-only previews shown before/alongside user projects. */
  isSample: boolean;
}

export interface NewProjectInput {
  name: string;
  accent?: ProjectAccent;
}

export type SaveStatusState = 'idle' | 'saving' | 'saved' | 'error';

export interface SaveStatus {
  state: SaveStatusState;
  lastSavedAt: number | null;
  errorMessage?: string;
}
