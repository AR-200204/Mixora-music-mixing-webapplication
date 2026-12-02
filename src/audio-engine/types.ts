/**
 * Shared types for the Mixora audio engine.
 *
 * The engine is framework-agnostic: it never imports React. UI code talks to it
 * through the public `AudioEngine` API and subscribes to `EngineSnapshot`s.
 */

/** Transport lifecycle states. */
export type TransportState =
  /** Not playing; position may be anywhere (0 after Stop). */
  | 'stopped'
  /** Decoding the buffers needed to start playback. */
  | 'loading'
  | 'playing'
  /** Paused; position is preserved for Resume. */
  | 'paused'
  /** Playback reached the end of the project. Play restarts from 0. */
  | 'ended';

/** Immutable snapshot of engine state, suitable for `useSyncExternalStore`. */
export interface EngineSnapshot {
  readonly state: TransportState;
  /** Timeline position (seconds) at the moment the snapshot was taken. */
  readonly position: number;
  /** Total project duration in seconds (end of the last clip). */
  readonly duration: number;
  readonly masterVolume: number;
  /** AudioContext state, or `'uninitialized'` before the first user gesture. */
  readonly contextState: AudioContextState | 'uninitialized' | 'interrupted';
  /** Assets that could not be loaded/decoded, keyed by asset id. */
  readonly assetErrors: Readonly<Record<string, string>>;
  /** True while one or more clips are being pitch-preserving time-stretched in the background. */
  readonly isTempoProcessing?: boolean;
  /** Monotonic revision counter; increments on every emitted change. */
  readonly revision: number;
}

export type EngineEvent =
  | { type: 'change'; snapshot: EngineSnapshot }
  | { type: 'ended'; snapshot: EngineSnapshot }
  | { type: 'asset-error'; assetId: string; message: string };

export type EngineListener = (event: EngineEvent) => void;

/** Loads the original audio Blob for an asset (e.g. from IndexedDB). */
export type AssetBlobLoader = (assetId: string) => Promise<Blob | null | undefined>;

/** Minimal timer abstraction so tests can drive the scheduler deterministically. */
export interface SchedulerTimer {
  setInterval(handler: () => void, ms: number): unknown;
  clearInterval(id: unknown): void;
}

/** Computed plan for starting one clip voice. */
export interface ClipPlaybackPlan {
  /** Seconds into the clip (relative to clip start) where playback begins. */
  localStart: number;
  /** Seconds into the playback buffer (original or stretched) where playback begins. */
  sourceOffset: number;
  /** Timeline duration (seconds) this voice will be audible from `localStart`. */
  playDuration: number;
  /** Effective clip length (timeline seconds) after clamping to the decoded buffer length. */
  effectiveDuration: number;
  /** Playback rate applied to AudioBufferSourceNode (`1` for normal/WSOLA, `tempoRatio` for Varispeed). */
  playbackRate?: number;
  /** Duration in buffer seconds passed to `source.start(when, offset, duration)`. */
  bufferDurationToRead?: number;
}

export interface EngineDebugInfo {
  activeVoiceCount: number;
  activeClipIds: string[];
  completedClipIds: string[];
  pendingAssetLoads: string[];
  cachedBufferCount: number;
  cachedBufferBytes: number;
  totalVoicesCreated: number;
}
