import type { EffectSpec } from '@/types/project';
import { EffectChain } from './effects/EffectChain';

/** Time constant for smoothed parameter changes (≈63% in 15 ms, settled in ~75 ms). */
export const PARAM_SMOOTHING_SEC = 0.015;

/**
 * Persistent per-track bus: every clip voice on the track connects to `input`.
 *
 * Signal flow:
 *   `input (GainNode) -> effectChain (EQ -> Delay -> Reverb) -> outputGain (GainNode) -> destination`
 *
 * `outputGain` carries the *effective* track gain (volume × mute × solo), so
 * volume, mute, solo, and effect changes are all applied as smooth parameter
 * ramps without restarting any playing clips.
 */
export class TrackNode {
  readonly trackId: string;
  readonly input: GainNode;
  readonly effectChain: EffectChain;
  readonly outputGain: GainNode;
  private targetGain: number;
  private disposed = false;

  constructor(
    private readonly ctx: BaseAudioContext,
    trackId: string,
    destination: AudioNode,
    initialGain: number,
    initialEffects?: readonly EffectSpec[],
  ) {
    this.trackId = trackId;
    this.input = ctx.createGain();
    this.input.gain.value = 1;

    this.effectChain = new EffectChain(ctx, initialEffects);

    this.outputGain = ctx.createGain();
    this.outputGain.gain.value = initialGain;
    this.targetGain = initialGain;

    this.input.connect(this.effectChain.input);
    this.effectChain.output.connect(this.outputGain);
    this.outputGain.connect(destination);
  }

  get gain(): number {
    return this.targetGain;
  }

  /** Smoothly moves the track gain to `value` (no clicks, no restarts). */
  setGain(value: number): void {
    if (this.disposed || value === this.targetGain) return;
    this.targetGain = value;
    const param = this.outputGain.gain;
    const now = this.ctx.currentTime;
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    param.setTargetAtTime(value, now, PARAM_SMOOTHING_SEC);
  }

  /** Smoothly updates the track's EQ, Reverb, and Delay effect settings. */
  setEffects(effects: readonly EffectSpec[] | undefined): void {
    if (this.disposed) return;
    this.effectChain.setEffects(effects);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    try {
      this.input.disconnect();
    } catch {
      /* already disconnected */
    }
    this.effectChain.dispose();
    try {
      this.outputGain.disconnect();
    } catch {
      /* already disconnected */
    }
  }
}
