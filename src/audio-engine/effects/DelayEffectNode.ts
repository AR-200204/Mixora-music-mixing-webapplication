import { PARAM_SMOOTHING_SEC } from '@/audio-engine/TrackNode';
import {
  clampNumber,
  DELAY_DEFAULT_FEEDBACK,
  DELAY_DEFAULT_MIX,
  DELAY_DEFAULT_TIME_SEC,
  DELAY_MAX_FEEDBACK,
  DELAY_MAX_MIX,
  DELAY_MAX_TIME_SEC,
  DELAY_MIN_FEEDBACK,
  DELAY_MIN_MIX,
  DELAY_MIN_TIME_SEC,
  type DelayEffectSpec,
} from './effectDefaults';

/**
 * Stereo Delay Effect Node with Safe Feedback Loop.
 *
 * Signal graph:
 * - Dry path: `input -> dryGain -> output`
 * - Wet path: `input -> delayNode -> wetGain -> output`
 * - Feedback loop: `delayNode -> feedbackGain -> delayNode`
 *
 * Feedback gain is strictly clamped to `<= DELAY_MAX_FEEDBACK` (`0.85`) and zeroed
 * when the effect is disabled so unstable feedback oscillation and runaway volume
 * can never occur.
 */
export class DelayEffectNode {
  readonly input: GainNode;
  readonly output: GainNode;
  readonly dryGain: GainNode;
  readonly wetGain: GainNode;
  readonly delayNode: DelayNode;
  readonly feedbackGain: GainNode;

  private readonly ctx: BaseAudioContext;
  private enabled = false;
  private params: DelayEffectSpec['params'] = {
    time: DELAY_DEFAULT_TIME_SEC,
    feedback: DELAY_DEFAULT_FEEDBACK,
    mix: DELAY_DEFAULT_MIX,
  };
  private disposed = false;

  constructor(ctx: BaseAudioContext, initialSpec?: DelayEffectSpec) {
    this.ctx = ctx;

    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.dryGain = ctx.createGain();
    this.wetGain = ctx.createGain();
    this.delayNode = ctx.createDelay(2.0);
    this.feedbackGain = ctx.createGain();

    // Dry path
    this.input.connect(this.dryGain);
    this.dryGain.connect(this.output);

    // Wet + feedback path
    this.input.connect(this.delayNode);
    this.delayNode.connect(this.wetGain);
    this.wetGain.connect(this.output);

    this.delayNode.connect(this.feedbackGain);
    this.feedbackGain.connect(this.delayNode);

    this.dryGain.gain.value = 1;
    this.wetGain.gain.value = 0;
    this.feedbackGain.gain.value = 0;
    this.delayNode.delayTime.value = DELAY_DEFAULT_TIME_SEC;

    if (initialSpec) {
      this.apply(initialSpec, true);
    }
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  get currentParams(): Readonly<DelayEffectSpec['params']> {
    return this.params;
  }

  apply(spec: Pick<DelayEffectSpec, 'enabled' | 'params'>, immediate = false): void {
    if (this.disposed) return;

    const time = clampNumber(
      spec.params.time,
      DELAY_MIN_TIME_SEC,
      DELAY_MAX_TIME_SEC,
      DELAY_DEFAULT_TIME_SEC,
    );
    const feedback = clampNumber(
      spec.params.feedback,
      DELAY_MIN_FEEDBACK,
      DELAY_MAX_FEEDBACK,
      DELAY_DEFAULT_FEEDBACK,
    );
    const mix = clampNumber(spec.params.mix, DELAY_MIN_MIX, DELAY_MAX_MIX, DELAY_DEFAULT_MIX);

    this.enabled = Boolean(spec.enabled);
    this.params = { time, feedback, mix };

    const dry = this.enabled ? 1 - mix * 0.35 : 1;
    const wet = this.enabled ? mix : 0;
    const effectiveFeedback = this.enabled ? feedback : 0;

    this.rampParam(this.delayNode.delayTime, time, immediate);
    this.rampParam(this.feedbackGain.gain, effectiveFeedback, immediate);
    this.rampParam(this.dryGain.gain, dry, immediate);
    this.rampParam(this.wetGain.gain, wet, immediate);
  }

  private rampParam(param: AudioParam, target: number, immediate: boolean): void {
    const now = this.ctx.currentTime;
    param.cancelScheduledValues(now);
    if (immediate) {
      param.value = target;
      param.setValueAtTime(target, now);
    } else {
      param.setValueAtTime(param.value, now);
      param.setTargetAtTime(target, now, PARAM_SMOOTHING_SEC);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    try {
      this.input.disconnect();
      this.dryGain.disconnect();
      this.wetGain.disconnect();
      this.delayNode.disconnect();
      this.feedbackGain.disconnect();
      this.output.disconnect();
    } catch {
      /* ignore */
    }
  }
}
