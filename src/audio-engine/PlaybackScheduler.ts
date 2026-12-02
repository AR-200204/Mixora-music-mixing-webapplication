import type { ProjectClip } from '@/types/project';
import { getClipPreservePitch, getClipTempoRatio, isClipTempoStretched } from '@/lib/beatGrid';
import { stretchedBufferCacheKey } from '@/audio/timeStretch';
import type { AudioClock } from './AudioClock';
import { AssetLoadError, type AudioBufferCache } from './AudioBufferCache';
import { ClipNode } from './ClipNode';
import { computeClipPlayback, effectiveClipDuration } from './mixMath';
import type { SchedulerTimer } from './types';

/** Never schedule closer than this to "now" — gives the audio thread time to pick it up. */
export const MIN_SCHEDULE_LEAD_SEC = 0.01;

export interface PlaybackSchedulerDeps {
  ctx: BaseAudioContext;
  clock: AudioClock;
  buffers: AudioBufferCache;
  getClips: () => readonly ProjectClip[];
  getDestination: (trackId: string) => AudioNode | undefined;
  onAssetError: (assetId: string, error: AssetLoadError) => void;
  /** Called after every scheduling pass with the current position (used for end detection). */
  onTick?: (position: number) => void;
  /** How far ahead of the playhead clips are scheduled (seconds). */
  lookaheadSec?: number;
  /** How far ahead buffers are decoded in the background (seconds). */
  prefetchSec?: number;
  /** Wake-up interval for the scheduling loop (ms). Timing itself uses AudioContext time. */
  intervalMs?: number;
  /** Set false in tests to drive `tick()` manually. */
  autoTick?: boolean;
  timer?: SchedulerTimer;
}

const defaultTimer: SchedulerTimer = {
  setInterval: (handler, ms) => globalThis.setInterval(handler, ms),
  clearInterval: (id) => globalThis.clearInterval(id as ReturnType<typeof setInterval>),
};

/**
 * Look-ahead clip scheduler ("two clocks" pattern).
 *
 * A JS timer merely *wakes up* the scheduler every ~50 ms; all start/stop
 * times are computed from `AudioContext.currentTime` via the `AudioClock`, so
 * timer jitter never affects audio timing. Each pass schedules every clip
 * that starts within the look-ahead window and isn't already playing.
 *
 * Guarantees:
 * - One active voice per clip (no duplicate playback).
 * - Clips that finished in this session are not restarted.
 * - If a buffer arrives late, the clip starts at the correct offset for the
 *   current position instead of starting from its beginning.
 */
export class PlaybackScheduler {
  private readonly deps: PlaybackSchedulerDeps;
  private readonly lookaheadSec: number;
  private readonly prefetchSec: number;
  private readonly intervalMs: number;
  private readonly timer: SchedulerTimer;
  private readonly voices = new Map<string, ClipNode>();
  private readonly completed = new Set<string>();
  private readonly loadRequested = new Set<string>();
  private timerId: unknown = null;
  private running = false;
  private session = 0;
  totalVoicesCreated = 0;

  constructor(deps: PlaybackSchedulerDeps) {
    this.deps = deps;
    this.lookaheadSec = deps.lookaheadSec ?? 1.5;
    this.prefetchSec = deps.prefetchSec ?? 10;
    this.intervalMs = deps.intervalMs ?? 50;
    this.timer = deps.timer ?? defaultTimer;
  }

  get isRunning(): boolean {
    return this.running;
  }

  /** Begins a playback session from the clock's current position. */
  start(): void {
    this.stop();
    this.running = true;
    this.session++;
    this.completed.clear();
    this.tick();
    if (this.deps.autoTick !== false) {
      this.timerId = this.timer.setInterval(() => this.tick(), this.intervalMs);
    }
  }

  /** Stops all voices (with de-click fades) and ends the session. */
  stop(): void {
    this.running = false;
    if (this.timerId !== null) {
      this.timer.clearInterval(this.timerId);
      this.timerId = null;
    }
    for (const voice of this.voices.values()) voice.stop();
    this.voices.clear();
    this.completed.clear();
  }

  /** One scheduling pass. Safe to call any time; no-op while stopped. */
  tick(): void {
    if (!this.running) return;
    const position = this.deps.clock.getPosition();
    const windowEnd = position + this.lookaheadSec;
    const prefetchEnd = position + this.prefetchSec;

    for (const clip of this.deps.getClips()) {
      if (this.voices.has(clip.id) || this.completed.has(clip.id)) continue;
      const needsWsola = isClipTempoStretched(clip) && getClipPreservePitch(clip);
      const ratio = getClipTempoRatio(clip);
      const buffer = needsWsola
        ? this.deps.buffers.getStretched(clip.assetId, ratio)
        : this.deps.buffers.get(clip.assetId);
      const clipEnd = clip.start + effectiveClipDuration(clip, buffer?.duration);
      if (clipEnd <= position) continue;
      if (clip.start > prefetchEnd) continue;

      if (!buffer) {
        if (needsWsola) {
          this.requestStretchedBuffer(clip.assetId, ratio);
        } else {
          this.requestBuffer(clip.assetId);
        }
        continue;
      }
      if (clip.start <= windowEnd) this.scheduleClip(clip, buffer);
    }

    this.deps.onTick?.(position);
  }

  /**
   * Re-plans a single clip after its data changed (or it was removed):
   * stops its voice and lets the next tick schedule it again if needed.
   */
  invalidateClip(clipId: string): void {
    const voice = this.voices.get(clipId);
    if (voice) {
      voice.stop();
      this.voices.delete(clipId);
    }
    this.completed.delete(clipId);
  }

  /** Stops voices for clips routed to a track that no longer exists. */
  invalidateTrack(trackId: string, clips: readonly ProjectClip[]): void {
    for (const clip of clips) if (clip.trackId === trackId) this.invalidateClip(clip.id);
  }

  /**
   * Schedules every clip from the current clock position at once (used for
   * offline rendering, where `currentTime` does not advance during scheduling).
   * All buffers must already be cached.
   */
  scheduleAll(): void {
    this.running = true;
    for (const clip of this.deps.getClips()) {
      if (this.voices.has(clip.id)) continue;
      const needsWsola = isClipTempoStretched(clip) && getClipPreservePitch(clip);
      const buffer = needsWsola
        ? this.deps.buffers.getStretched(clip.assetId, getClipTempoRatio(clip))
        : this.deps.buffers.get(clip.assetId);
      if (buffer) this.scheduleClip(clip, buffer, 0);
    }
    this.running = false;
  }

  getActiveClipIds(): string[] {
    return [...this.voices.keys()];
  }

  getCompletedClipIds(): string[] {
    return [...this.completed];
  }

  getVoice(clipId: string): ClipNode | undefined {
    return this.voices.get(clipId);
  }

  private requestBuffer(assetId: string): void {
    const buffers = this.deps.buffers;
    if (buffers.getFailure(assetId) || buffers.isLoading(assetId) || this.loadRequested.has(assetId)) return;
    this.loadRequested.add(assetId);
    const session = this.session;
    buffers
      .load(assetId)
      .then(() => {
        if (this.running && session === this.session) this.tick();
      })
      .catch((err: unknown) => {
        if (err instanceof AssetLoadError) this.deps.onAssetError(assetId, err);
      })
      .finally(() => this.loadRequested.delete(assetId));
  }

  private requestStretchedBuffer(assetId: string, tempoRatio: number): void {
    const buffers = this.deps.buffers;
    const key = stretchedBufferCacheKey(assetId, tempoRatio);
    if (buffers.getFailure(assetId) || buffers.isLoading(key) || this.loadRequested.has(key)) return;
    this.loadRequested.add(key);
    const session = this.session;
    buffers
      .loadStretched(assetId, tempoRatio)
      .then(() => {
        if (this.running && session === this.session) this.tick();
      })
      .catch((err: unknown) => {
        if (err instanceof AssetLoadError) this.deps.onAssetError(assetId, err);
      })
      .finally(() => this.loadRequested.delete(key));
  }

  private scheduleClip(clip: ProjectClip, buffer: AudioBuffer, minLead = MIN_SCHEDULE_LEAD_SEC): void {
    const { ctx, clock } = this.deps;
    const destination = this.deps.getDestination(clip.trackId);
    if (!destination) return;

    const now = ctx.currentTime;
    let startPosition = Math.max(clock.getPosition(), clip.start);
    let when = clock.timelineToContextTime(startPosition);

    // Too late to start exactly on time (e.g. buffer just finished decoding):
    // start as soon as possible, at the matching offset into the clip.
    const earliest = now + minLead;
    if (when < earliest) {
      startPosition += earliest - when;
      when = earliest;
    }

    const plan = computeClipPlayback(clip, startPosition, buffer.duration);
    if (!plan || plan.playDuration <= 0.001) return;

    const voice = new ClipNode(ctx, buffer, destination, clip, plan, when, (node, natural) => {
      if (this.voices.get(node.clipId) === node) {
        this.voices.delete(node.clipId);
        if (natural) this.completed.add(node.clipId);
      }
    });
    this.voices.set(clip.id, voice);
    this.totalVoicesCreated++;
  }
}
