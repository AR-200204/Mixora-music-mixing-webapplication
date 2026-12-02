import type { ProjectClip } from '@/types/project';
import { buildEnvelopeBreakpoints, clampGain, clipEnvelopeAt } from './mixMath';
import type { ClipPlaybackPlan } from './types';

/** Short ramp used when starting mid-clip or stopping, to avoid clicks. */
export const DECLICK_SEC = 0.006;

/**
 * One scheduled playback of a clip: `AudioBufferSourceNode → GainNode → track bus`.
 *
 * Source nodes are one-shot by spec, so a ClipNode is created per start and
 * discarded after it ends or is stopped. The gain node carries clip volume
 * and fade automation.
 */
export class ClipNode {
  readonly clipId: string;
  readonly assetId: string;
  readonly when: number;
  readonly endTime: number;
  private readonly ctx: BaseAudioContext;
  private readonly source: AudioBufferSourceNode;
  private readonly gainNode: GainNode;
  private stopped = false;
  private disposed = false;
  private naturallyEnded = false;

  constructor(
    ctx: BaseAudioContext,
    buffer: AudioBuffer,
    destination: AudioNode,
    clip: ProjectClip,
    plan: ClipPlaybackPlan,
    when: number,
    private readonly onEnded: (node: ClipNode, natural: boolean) => void,
  ) {
    this.ctx = ctx;
    this.clipId = clip.id;
    this.assetId = clip.assetId;
    this.when = when;
    this.endTime = when + plan.playDuration;

    this.source = ctx.createBufferSource();
    this.source.buffer = buffer;
    const playbackRate = plan.playbackRate ?? 1;
    if (this.source.playbackRate && Math.abs(playbackRate - 1) > 1e-4) {
      this.source.playbackRate.value = playbackRate;
    }
    this.gainNode = ctx.createGain();
    this.source.connect(this.gainNode);
    this.gainNode.connect(destination);

    this.scheduleEnvelope(clip, plan, when);

    this.source.onended = () => {
      this.naturallyEnded = !this.stopped;
      this.dispose();
      this.onEnded(this, this.naturallyEnded);
    };
    this.source.start(when, plan.sourceOffset, plan.bufferDurationToRead ?? plan.playDuration);
  }

  get isStopped(): boolean {
    return this.stopped;
  }

  /** The gain AudioParam (exposed for diagnostics/tests). */
  get gainParam(): AudioParam {
    return this.gainNode.gain;
  }

  get sourceNode(): AudioBufferSourceNode {
    return this.source;
  }

  /**
   * Writes clip gain + fade automation onto the gain param, starting at `when`.
   */
  private scheduleEnvelope(clip: ProjectClip, plan: ClipPlaybackPlan, when: number): void {
    const param = this.gainNode.gain;
    const base = clampGain(clip.gain);
    const duration = plan.effectiveDuration;
    const startFactor = clipEnvelopeAt(clip, plan.localStart, duration);

    param.cancelScheduledValues(0);
    let fromLocal = plan.localStart;

    if (plan.localStart > 0.0005 && startFactor > 0) {
      // Starting mid-clip at non-zero level (resume/seek): ramp up over a few ms to avoid a click.
      const declickEnd = Math.min(plan.localStart + DECLICK_SEC, duration);
      param.setValueAtTime(0, when);
      param.linearRampToValueAtTime(clipEnvelopeAt(clip, declickEnd, duration) * base, when + (declickEnd - plan.localStart));
      fromLocal = declickEnd;
    } else {
      param.setValueAtTime(startFactor * base, when);
    }

    for (const point of buildEnvelopeBreakpoints(clip, fromLocal, duration)) {
      param.linearRampToValueAtTime(point.v * base, when + (point.t - plan.localStart));
    }
  }

  /**
   * Stops the voice with a short fade-out (no click). Safe to call before the
   * scheduled start time — the source then never becomes audible.
   */
  stop(fadeSec = DECLICK_SEC): void {
    if (this.stopped || this.disposed) return;
    this.stopped = true;
    const now = this.ctx.currentTime;
    const param = this.gainNode.gain;
    try {
      if (now < this.when) {
        // Not started yet: cancel outright.
        this.source.stop(Math.max(now, 0));
        return;
      }
      if (typeof param.cancelAndHoldAtTime === 'function') {
        param.cancelAndHoldAtTime(now);
      } else {
        const current = param.value;
        param.cancelScheduledValues(now);
        param.setValueAtTime(current, now);
      }
      param.linearRampToValueAtTime(0, now + fadeSec);
      this.source.stop(now + fadeSec + 0.002);
    } catch {
      // Source may already be stopped; make sure resources are released.
      this.dispose();
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.source.onended = null;
    try {
      this.source.disconnect();
    } catch {
      /* already disconnected */
    }
    try {
      this.gainNode.disconnect();
    } catch {
      /* already disconnected */
    }
  }
}
