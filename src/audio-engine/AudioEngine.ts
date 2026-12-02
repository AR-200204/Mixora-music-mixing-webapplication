import type { EffectSpec, ProjectClip, ProjectRecord, ProjectTrack } from '@/types/project';
import { getClipPreservePitch, getClipTempoRatio, isClipTempoStretched } from '@/lib/beatGrid';
import { stretchedBufferCacheKey } from '@/audio/timeStretch';
import { AudioBufferCache, type AssetLoadError } from './AudioBufferCache';
import { AudioClock } from './AudioClock';
import { PlaybackScheduler } from './PlaybackScheduler';
import { TrackNode, PARAM_SMOOTHING_SEC } from './TrackNode';
import { EffectChain } from './effects/EffectChain';
import { clampGain, clipSignature, computeClipPlayback, computeTimelineDuration, resolveTrackGains } from './mixMath';
import { claimPlayback, releasePlayback } from './playbackCoordinator';
import type {
  AssetBlobLoader,
  EngineDebugInfo,
  EngineEvent,
  EngineListener,
  EngineSnapshot,
  SchedulerTimer,
  TransportState,
} from './types';

export interface AudioEngineOptions {
  /** Loads the original audio Blob for an asset id (IndexedDB in the app). */
  loadAssetBlob: AssetBlobLoader;
  /** Creates the AudioContext. Defaults to a realtime `AudioContext`. */
  createContext?: () => BaseAudioContext;
  /** Safety lead between pressing Play and the first sample (seconds). */
  startLeadSec?: number;
  lookaheadSec?: number;
  prefetchSec?: number;
  tickIntervalMs?: number;
  /** Disable in tests to drive the scheduler with `engine.tick()`. */
  autoTick?: boolean;
  timer?: SchedulerTimer;
  maxCacheBytes?: number;
  /** Identifier used with the playback coordinator. */
  ownerId?: string;
}

type AudioContextCtor = new (options?: AudioContextOptions) => AudioContext;

function defaultCreateContext(): BaseAudioContext {
  const Ctor: AudioContextCtor | undefined =
    typeof window !== 'undefined'
      ? window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext
      : undefined;
  if (!Ctor) throw new Error('The Web Audio API is not supported in this browser.');
  return new Ctor({ latencyHint: 'interactive' });
}

function isRealtimeContext(ctx: BaseAudioContext): ctx is AudioContext {
  return typeof (ctx as AudioContext).resume === 'function' && typeof (ctx as AudioContext).close === 'function';
}

/**
 * Mixora's project playback engine.
 *
 * Signal graph:
 *   clip voices → TrackNode (volume·mute·solo) → master gain → analyser → destination
 *
 * The engine owns its AudioContext (created lazily on the first user gesture
 * to satisfy autoplay policies), a look-ahead `PlaybackScheduler`, an
 * `AudioClock` driven by `AudioContext.currentTime` and a decoded
 * `AudioBufferCache`. React drives it via `setProject()` + transport methods
 * and observes it via `subscribe()` / `getSnapshot()`.
 */
export class AudioEngine {
  private readonly options: AudioEngineOptions;
  private readonly buffers: AudioBufferCache;
  private readonly listeners = new Set<EngineListener>();
  private readonly startLeadSec: number;

  private ctx: BaseAudioContext | null = null;
  private clock: AudioClock | null = null;
  private scheduler: PlaybackScheduler | null = null;
  private masterEffects: EffectChain | null = null;
  private masterGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private analyserData: Float32Array<ArrayBuffer> | null = null;
  private readonly trackNodes = new Map<string, TrackNode>();

  private project: ProjectRecord | null = null;
  private clipsList: ProjectClip[] = [];
  private clipSignatures = new Map<string, string>();
  private duration = 0;
  private masterVolume = 1;

  private state: TransportState = 'stopped';
  /** Position used while not running (stopped/paused/ended or before a context exists). */
  private idlePosition = 0;
  private playToken = 0;
  private assetErrors: Record<string, string> = {};
  private snapshot: EngineSnapshot;
  private revision = 0;

  constructor(options: AudioEngineOptions) {
    this.options = options;
    this.startLeadSec = options.startLeadSec ?? 0.05;
    this.buffers = new AudioBufferCache({
      loadBlob: options.loadAssetBlob,
      maxBytes: options.maxCacheBytes,
      onStretchingChange: () => this.emitChange(),
    });
    this.snapshot = this.buildSnapshot();
  }

  /* ------------------------------------------------------------------ */
  /*  Subscription                                                       */
  /* ------------------------------------------------------------------ */

  subscribe = (listener: EngineListener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Stable snapshot reference between changes (for `useSyncExternalStore`). */
  getSnapshot = (): EngineSnapshot => this.snapshot;

  /* ------------------------------------------------------------------ */
  /*  Project data                                                       */
  /* ------------------------------------------------------------------ */

  /**
   * Updates the project the engine plays. Applies track/master gain changes as
   * smooth ramps and re-plans only clips whose data actually changed, so
   * playback is never restarted unnecessarily.
   */
  setProject(project: ProjectRecord | null): void {
    const previousTracks = this.project?.tracks ?? [];
    this.project = project;
    const clips = project ? Object.values(project.clips) : [];
    this.clipsList = clips;

    // Re-plan changed / removed clips.
    const nextSignatures = new Map<string, string>();
    for (const clip of clips) nextSignatures.set(clip.id, clipSignature(clip));
    for (const [clipId, signature] of this.clipSignatures) {
      if (nextSignatures.get(clipId) !== signature) this.scheduler?.invalidateClip(clipId);
    }
    this.clipSignatures = nextSignatures;

    // Release decoded & stretched buffers no longer referenced by any clip.
    const referenced = new Set<string>();
    const referencedAssets = new Set<string>();
    for (const c of clips) {
      referenced.add(c.assetId);
      referencedAssets.add(c.assetId);
      if (isClipTempoStretched(c) && getClipPreservePitch(c)) {
        referenced.add(stretchedBufferCacheKey(c.assetId, getClipTempoRatio(c)));
      }
    }
    this.buffers.setReferencedAssets(referenced);
    let errorsChanged = false;
    for (const assetId of Object.keys(this.assetErrors)) {
      if (!referencedAssets.has(assetId)) {
        delete this.assetErrors[assetId];
        errorsChanged = true;
      }
    }
    if (errorsChanged) this.assetErrors = { ...this.assetErrors };

    this.syncTracks(project?.tracks ?? [], previousTracks);
    this.applyMasterVolume(project?.master.volume ?? 1);
    this.masterEffects?.setEffects(project?.master.effects);

    this.duration = computeTimelineDuration(clips);
    if (!this.isRunning() && this.idlePosition > this.duration) this.idlePosition = this.duration;
    if (this.state === 'ended' && this.idlePosition < this.duration) this.state = 'paused';
    this.emitChange();
    this.scheduler?.tick();
  }

  getProject(): ProjectRecord | null {
    return this.project;
  }

  /* ------------------------------------------------------------------ */
  /*  Transport                                                          */
  /* ------------------------------------------------------------------ */

  /**
   * Starts (or resumes) playback from the current position. Must be called from
   * a user gesture the first time so the AudioContext may start.
   */
  async play(): Promise<void> {
    if (this.state === 'playing' || this.state === 'loading') return;
    const ctx = this.ensureContext();
    claimPlayback({ id: this.ownerId, pause: () => this.pause() });

    if (isRealtimeContext(ctx) && ctx.state !== 'running') {
      try {
        await ctx.resume();
      } catch {
        /* reported through contextState */
      }
    }

    if (this.state === 'ended' || this.idlePosition >= this.duration - 0.0005) this.idlePosition = 0;
    if (this.clipsList.length === 0 || this.duration <= 0) {
      this.emitChange();
      return;
    }

    const token = ++this.playToken;
    this.state = 'loading';
    this.emitChange();

    // Decode only what is needed to start: clips audible within the first look-ahead window.
    await this.preloadWindow(this.idlePosition, this.options.lookaheadSec ?? 1.5);
    if (token !== this.playToken || this.state !== 'loading') return;

    this.startScheduler(this.idlePosition);
    this.state = 'playing';
    this.emitChange();
  }

  /** Pauses, keeping the timeline position. */
  pause(): void {
    if (this.state === 'loading') {
      this.playToken++;
      this.state = 'paused';
      releasePlayback(this.ownerId);
      this.emitChange();
      return;
    }
    if (this.state !== 'playing') return;
    this.idlePosition = Math.min(this.clock?.pause() ?? this.idlePosition, this.duration);
    this.scheduler?.stop();
    this.state = 'paused';
    releasePlayback(this.ownerId);
    this.emitChange();
  }

  /** Resumes from a paused position (alias of `play`). */
  resume(): Promise<void> {
    return this.play();
  }

  togglePlay(): Promise<void> {
    if (this.state === 'playing' || this.state === 'loading') {
      this.pause();
      return Promise.resolve();
    }
    return this.play();
  }

  /** Stops playback and returns to the beginning. */
  stop(): void {
    this.playToken++;
    this.scheduler?.stop();
    this.clock?.pause();
    this.clock?.setPosition(0);
    this.idlePosition = 0;
    this.state = 'stopped';
    releasePlayback(this.ownerId);
    this.emitChange();
  }

  /** Moves the playhead; works while stopped, paused or playing. */
  seek(position: number): void {
    const target = Math.max(0, Math.min(Number.isFinite(position) ? position : 0, this.duration));
    if (this.state === 'playing' && this.ctx && this.scheduler && this.clock) {
      this.scheduler.stop();
      this.startScheduler(target);
    } else {
      this.idlePosition = target;
      this.clock?.setPosition(target);
      if (this.state === 'ended') this.state = target < this.duration ? 'paused' : 'ended';
    }
    this.emitChange();
  }

  /** Jumps to 0 and plays. */
  async restart(): Promise<void> {
    this.seek(0);
    if (this.state !== 'playing') await this.play();
  }

  getPosition(): number {
    if (this.isRunning() && this.clock) return Math.min(this.clock.getPosition(), this.duration);
    return this.idlePosition;
  }

  /**
   * Position adjusted for output latency, for drawing the playhead in sync with
   * what is actually heard (Bluetooth outputs can add 100–200 ms).
   */
  getVisualPosition(): number {
    const position = this.getPosition();
    if (!this.isRunning() || !this.ctx || !isRealtimeContext(this.ctx)) return position;
    const latency = this.ctx.outputLatency || this.ctx.baseLatency || 0;
    return Math.max(0, position - latency);
  }

  getDuration(): number {
    return this.duration;
  }

  getState(): TransportState {
    return this.state;
  }

  /* ------------------------------------------------------------------ */
  /*  Mixer controls (direct API; React normally changes the project)    */
  /* ------------------------------------------------------------------ */

  setMasterVolume(volume: number): void {
    if (this.project) this.project = { ...this.project, master: { ...this.project.master, volume } };
    this.applyMasterVolume(volume);
    this.emitChange();
  }

  setTrackVolume(trackId: string, volume: number): void {
    this.patchTrack(trackId, { volume });
  }

  setTrackMute(trackId: string, mute: boolean): void {
    this.patchTrack(trackId, { mute });
  }

  setTrackSolo(trackId: string, solo: boolean): void {
    this.patchTrack(trackId, { solo });
  }

  setTrackPan(trackId: string, pan: number): void {
    this.patchTrack(trackId, { pan });
  }

  /** Current effective gain applied to a track bus (after mute/solo). */
  getTrackGain(trackId: string): number | undefined {
    return this.trackNodes.get(trackId)?.gain;
  }

  /** Current stereo pan applied to a track bus (-1..+1). */
  getTrackPan(trackId: string): number | undefined {
    return this.trackNodes.get(trackId)?.pan;
  }

  /** Direct access to a track node (for diagnostics and effect inspection in tests). */
  getTrackNode(trackId: string): TrackNode | undefined {
    return this.trackNodes.get(trackId);
  }

  /** Direct access to the master effect chain (for diagnostics and tests). */
  getMasterEffectChain(): EffectChain | null {
    return this.masterEffects;
  }

  /** Updates a track's effects in real time without restarting playback. */
  setTrackEffects(trackId: string, effects: EffectSpec[]): void {
    this.patchTrack(trackId, { effects });
  }

  /** Updates the master effect chain in real time without restarting playback. */
  setMasterEffects(effects: EffectSpec[]): void {
    if (this.project) {
      this.project = {
        ...this.project,
        master: {
          ...this.project.master,
          effects,
        },
      };
    }
    this.masterEffects?.setEffects(effects);
    this.emitChange();
  }

  /** Peak absolute sample value on the master output (0..1+), for metering. */
  getOutputPeak(): number {
    if (!this.analyser || !this.analyserData) return 0;
    this.analyser.getFloatTimeDomainData(this.analyserData);
    let peak = 0;
    for (let i = 0; i < this.analyserData.length; i++) {
      const v = Math.abs(this.analyserData[i]!);
      if (v > peak) peak = v;
    }
    return peak;
  }

  /* ------------------------------------------------------------------ */
  /*  Loading, offline scheduling, lifecycle                             */
  /* ------------------------------------------------------------------ */

  /** Decodes every asset (and prepares WSOLA-stretched buffers) referenced by the project. */
  async preloadAll(): Promise<void> {
    this.ensureContext();
    const ids = new Set(this.clipsList.map((c) => c.assetId));
    const stretchedJobs = new Map<string, { assetId: string; ratio: number }>();
    for (const c of this.clipsList) {
      if (isClipTempoStretched(c) && getClipPreservePitch(c)) {
        const ratio = getClipTempoRatio(c);
        stretchedJobs.set(stretchedBufferCacheKey(c.assetId, ratio), {
          assetId: c.assetId,
          ratio,
        });
      }
    }
    await Promise.allSettled([
      ...[...ids].map((id) => this.loadAsset(id)),
      ...[...stretchedJobs.values()].map(({ assetId, ratio }) =>
        this.loadStretchedAsset(assetId, ratio),
      ),
    ]);
  }

  /**
   * Schedules the whole project into the engine's context starting at
   * `position`. Intended for `OfflineAudioContext` rendering, where time does
   * not advance while scheduling. Call `preloadAll()` first.
   */
  scheduleAllForOffline(position = 0): void {
    const ctx = this.ensureContext();
    this.clock!.start(position, ctx.currentTime);
    this.scheduler!.scheduleAll();
  }

  /** Runs one scheduling pass immediately (tests / diagnostics). */
  tick(): void {
    this.scheduler?.tick();
  }

  getDebugInfo(): EngineDebugInfo {
    const stats = this.buffers.stats();
    return {
      activeVoiceCount: this.scheduler?.getActiveClipIds().length ?? 0,
      activeClipIds: this.scheduler?.getActiveClipIds() ?? [],
      completedClipIds: this.scheduler?.getCompletedClipIds() ?? [],
      pendingAssetLoads: this.buffers.pendingLoads(),
      cachedBufferCount: stats.count,
      cachedBufferBytes: stats.bytes,
      totalVoicesCreated: this.scheduler?.totalVoicesCreated ?? 0,
    };
  }

  /** Direct access for diagnostics and tests. */
  getContext(): BaseAudioContext | null {
    return this.ctx;
  }

  getScheduler(): PlaybackScheduler | null {
    return this.scheduler;
  }

  getBufferCache(): AudioBufferCache {
    return this.buffers;
  }

  /**
   * Stops playback and releases the AudioContext and decoded buffers. The
   * engine stays usable: the next `play()` creates a fresh context.
   */
  dispose(): void {
    this.playToken++;
    this.scheduler?.stop();
    releasePlayback(this.ownerId);
    for (const node of this.trackNodes.values()) node.dispose();
    this.trackNodes.clear();
    this.masterEffects?.dispose();
    this.masterEffects = null;
    const ctx = this.ctx;
    this.ctx = null;
    this.clock = null;
    this.scheduler = null;
    this.masterGain = null;
    this.analyser = null;
    this.analyserData = null;
    this.buffers.clear();
    this.buffers.setContext(null);
    if (ctx && isRealtimeContext(ctx) && ctx.state !== 'closed') {
      void ctx.close().catch(() => undefined);
    }
    if (this.state === 'playing' || this.state === 'loading') this.state = 'paused';
    this.emitChange();
  }

  /* ------------------------------------------------------------------ */
  /*  Internals                                                          */
  /* ------------------------------------------------------------------ */

  private get ownerId(): string {
    return this.options.ownerId ?? 'project-engine';
  }

  private isRunning(): boolean {
    return this.state === 'playing' && !!this.clock?.isRunning;
  }

  private ensureContext(): BaseAudioContext {
    if (this.ctx) return this.ctx;
    const ctx = (this.options.createContext ?? defaultCreateContext)();
    this.ctx = ctx;
    this.buffers.setContext(ctx);

    const masterFx = new EffectChain(ctx, this.project?.master.effects);
    this.masterEffects = masterFx;

    const master = ctx.createGain();
    master.gain.value = this.masterVolume;
    this.masterGain = master;

    masterFx.output.connect(master);

    if (typeof ctx.createAnalyser === 'function') {
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      master.connect(analyser);
      analyser.connect(ctx.destination);
      this.analyser = analyser;
      this.analyserData = new Float32Array(new ArrayBuffer(analyser.fftSize * 4));
    } else {
      master.connect(ctx.destination);
    }

    this.clock = new AudioClock(() => ctx.currentTime);
    this.clock.setPosition(this.idlePosition);
    this.scheduler = new PlaybackScheduler({
      ctx,
      clock: this.clock,
      buffers: this.buffers,
      getClips: () => this.clipsList,
      getDestination: (trackId) => this.trackNodes.get(trackId)?.input,
      onAssetError: (assetId, error) => this.handleAssetError(assetId, error),
      onTick: (position) => this.checkForEnd(position),
      lookaheadSec: this.options.lookaheadSec,
      prefetchSec: this.options.prefetchSec,
      intervalMs: this.options.tickIntervalMs,
      autoTick: this.options.autoTick,
      timer: this.options.timer,
    });

    if (isRealtimeContext(ctx)) {
      ctx.onstatechange = () => {
        // e.g. the OS interrupted audio or the context was suspended by the browser.
        if (ctx.state !== 'running' && this.state === 'playing') this.pause();
        else this.emitChange();
      };
    }

    this.syncTracks(this.project?.tracks ?? [], []);
    return ctx;
  }

  private startScheduler(position: number): void {
    const ctx = this.ctx!;
    this.clock!.start(position, ctx.currentTime + this.startLeadSec);
    this.scheduler!.start();
  }

  private async preloadWindow(position: number, windowSec: number): Promise<void> {
    const needed = new Set<string>();
    const stretchedJobs = new Map<string, { assetId: string; ratio: number }>();
    for (const clip of this.clipsList) {
      if (clip.start <= position + windowSec && computeClipPlayback(clip, position) !== null) {
        needed.add(clip.assetId);
        if (isClipTempoStretched(clip) && getClipPreservePitch(clip)) {
          const ratio = getClipTempoRatio(clip);
          stretchedJobs.set(stretchedBufferCacheKey(clip.assetId, ratio), {
            assetId: clip.assetId,
            ratio,
          });
        }
      }
    }
    await Promise.allSettled([
      ...[...needed].map((id) => this.loadAsset(id)),
      ...[...stretchedJobs.values()].map(({ assetId, ratio }) =>
        this.loadStretchedAsset(assetId, ratio),
      ),
    ]);
  }

  private async loadAsset(assetId: string): Promise<AudioBuffer | undefined> {
    try {
      return await this.buffers.load(assetId);
    } catch (err) {
      this.handleAssetError(assetId, err as AssetLoadError);
      return undefined;
    }
  }

  private async loadStretchedAsset(
    assetId: string,
    tempoRatio: number,
  ): Promise<AudioBuffer | undefined> {
    try {
      return await this.buffers.loadStretched(assetId, tempoRatio);
    } catch (err) {
      this.handleAssetError(assetId, err as AssetLoadError);
      return undefined;
    }
  }

  private handleAssetError(assetId: string, error: AssetLoadError): void {
    if (this.assetErrors[assetId] === error.message) return;
    this.assetErrors = { ...this.assetErrors, [assetId]: error.message };
    this.emit({ type: 'asset-error', assetId, message: error.message });
    this.emitChange();
  }

  private checkForEnd(position: number): void {
    if (this.state !== 'playing' || position < this.duration) return;
    this.scheduler?.stop();
    this.clock?.pause();
    this.clock?.setPosition(this.duration);
    this.idlePosition = this.duration;
    this.state = 'ended';
    releasePlayback(this.ownerId);
    this.emitChange();
    this.emit({ type: 'ended', snapshot: this.snapshot });
  }

  private patchTrack(trackId: string, patch: Partial<ProjectTrack>): void {
    if (!this.project) return;
    const tracks = this.project.tracks.map((t) => (t.id === trackId ? { ...t, ...patch } : t));
    const previous = this.project.tracks;
    this.project = { ...this.project, tracks };
    this.syncTracks(tracks, previous);
    this.emitChange();
  }

  private syncTracks(tracks: readonly ProjectTrack[], previous: readonly ProjectTrack[]): void {
    if (!this.ctx || !this.masterGain) return;
    const busDestination = this.masterEffects?.input ?? this.masterGain;
    const gains = resolveTrackGains(tracks);
    const ids = new Set(tracks.map((t) => t.id));

    for (const [trackId, node] of this.trackNodes) {
      if (!ids.has(trackId)) {
        this.scheduler?.invalidateTrack(trackId, this.clipsList);
        node.dispose();
        this.trackNodes.delete(trackId);
      }
    }
    for (const track of tracks) {
      const gain = gains.get(track.id) ?? 0;
      const node = this.trackNodes.get(track.id);
      if (node) {
        node.setGain(gain);
        node.setPan(track.pan);
        node.setEffects(track.effects);
      } else {
        this.trackNodes.set(
          track.id,
          new TrackNode(this.ctx, track.id, busDestination, gain, track.effects, track.pan),
        );
      }
    }
    void previous;
  }

  private applyMasterVolume(volume: number): void {
    const value = clampGain(volume);
    if (value === this.masterVolume && this.masterGain) return;
    this.masterVolume = value;
    if (!this.masterGain || !this.ctx) return;
    const param = this.masterGain.gain;
    const now = this.ctx.currentTime;
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    param.setTargetAtTime(value, now, PARAM_SMOOTHING_SEC);
  }

  private buildSnapshot(): EngineSnapshot {
    let contextState: EngineSnapshot['contextState'] = 'uninitialized';
    if (this.ctx) contextState = isRealtimeContext(this.ctx) ? (this.ctx.state as EngineSnapshot['contextState']) : 'running';
    return Object.freeze({
      state: this.state,
      position: this.getPosition(),
      duration: this.duration,
      masterVolume: this.masterVolume,
      contextState,
      assetErrors: this.assetErrors,
      isTempoProcessing: this.buffers.isStretching(),
      revision: ++this.revision,
    });
  }

  private emitChange(): void {
    this.snapshot = this.buildSnapshot();
    this.emit({ type: 'change', snapshot: this.snapshot });
  }

  private emit(event: EngineEvent): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(event);
      } catch {
        /* listener errors must not break the engine */
      }
    }
  }
}
