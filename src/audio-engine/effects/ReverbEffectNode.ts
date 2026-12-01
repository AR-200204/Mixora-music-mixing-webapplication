import { PARAM_SMOOTHING_SEC } from '@/audio-engine/TrackNode';
import {
  clampNumber,
  REVERB_DEFAULT_DECAY_SEC,
  REVERB_DEFAULT_MIX,
  REVERB_DEFAULT_PREDELAY_SEC,
  REVERB_MAX_DECAY_SEC,
  REVERB_MAX_MIX,
  REVERB_MAX_PREDELAY_SEC,
  REVERB_MIN_DECAY_SEC,
  REVERB_MIN_MIX,
  REVERB_MIN_PREDELAY_SEC,
  type ReverbEffectSpec,
} from './effectDefaults';

/**
 * Cache of generated stereo impulse responses keyed by `"${sampleRate}:${quantizedDecay}"`
 * so dragging a slider or sharing decay settings across tracks does not regenerate
 * impulse buffers unnecessarily.
 */
const impulseResponseCache = new Map<string, AudioBuffer>();
const MAX_IR_CACHE_ENTRIES = 24;

/** Quantizes decay to 0.1s steps so subtle slider movements reuse cached IRs. */
export function quantizeReverbDecay(decaySec: number): number {
  const clamped = clampNumber(
    decaySec,
    REVERB_MIN_DECAY_SEC,
    REVERB_MAX_DECAY_SEC,
    REVERB_DEFAULT_DECAY_SEC,
  );
  return Math.round(clamped * 10) / 10;
}

/**
 * Generates (or returns from cache) an exponentially decaying stereo noise
 * impulse response buffer for `ConvolverNode`.
 */
export function getOrCreateImpulseResponse(
  ctx: BaseAudioContext,
  decaySec: number,
): AudioBuffer {
  const qDecay = quantizeReverbDecay(decaySec);
  const sampleRate = ctx.sampleRate || 44100;
  const key = `${sampleRate}:${qDecay.toFixed(1)}`;
  const cached = impulseResponseCache.get(key);
  if (cached) return cached;

  const length = Math.max(1, Math.floor(sampleRate * qDecay));
  const buffer = ctx.createBuffer(2, length, sampleRate);

  // Deterministic PRNG so tests and renders are repeatable
  let seed = (Math.round(qDecay * 1000) ^ 0x5f3759df) >>> 0;
  const nextRand = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2147483648 - 1;
  };

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      const progress = i / length;
      const envelope = Math.pow(1 - progress, 2.6);
      data[i] = nextRand() * envelope * 0.5;
    }
  }

  if (impulseResponseCache.size >= MAX_IR_CACHE_ENTRIES) {
    const oldestKey = impulseResponseCache.keys().next().value;
    if (oldestKey) impulseResponseCache.delete(oldestKey);
  }
  impulseResponseCache.set(key, buffer);
  return buffer;
}

/**
 * Reverb Effect Node (`input` -> Dry + [Pre-Delay -> Convolver -> Wet] -> `output`).
 *
 * - Uses a cached procedural stereo impulse response so slider movements do not
 *   reallocate large buffers on every pixel.
 * - Uses smooth wet/dry gain ramping when enabled/disabled or when `mix` changes.
 */
export class ReverbEffectNode {
  readonly input: GainNode;
  readonly output: GainNode;
  readonly dryGain: GainNode;
  readonly wetGain: GainNode;
  readonly preDelayNode: DelayNode;
  readonly convolver: ConvolverNode;

  private readonly ctx: BaseAudioContext;
  private enabled = false;
  private appliedQuantizedDecay = -1;
  private params: ReverbEffectSpec['params'] = {
    mix: REVERB_DEFAULT_MIX,
    decay: REVERB_DEFAULT_DECAY_SEC,
    preDelay: REVERB_DEFAULT_PREDELAY_SEC,
  };
  private disposed = false;
  irGenerationCount = 0;

  constructor(ctx: BaseAudioContext, initialSpec?: ReverbEffectSpec) {
    this.ctx = ctx;

    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.dryGain = ctx.createGain();
    this.wetGain = ctx.createGain();
    this.preDelayNode = ctx.createDelay(1.0);
    this.convolver = ctx.createConvolver();

    // Dry path
    this.input.connect(this.dryGain);
    this.dryGain.connect(this.output);

    // Wet path
    this.input.connect(this.preDelayNode);
    this.preDelayNode.connect(this.convolver);
    this.convolver.connect(this.wetGain);
    this.wetGain.connect(this.output);

    // Default to dry-only until enabled
    this.dryGain.gain.value = 1;
    this.wetGain.gain.value = 0;

    if (initialSpec) {
      this.apply(initialSpec, true);
    }
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  get currentParams(): Readonly<ReverbEffectSpec['params']> {
    return this.params;
  }

  apply(spec: Pick<ReverbEffectSpec, 'enabled' | 'params'>, immediate = false): void {
    if (this.disposed) return;

    const mix = clampNumber(spec.params.mix, REVERB_MIN_MIX, REVERB_MAX_MIX, REVERB_DEFAULT_MIX);
    const decay = clampNumber(
      spec.params.decay,
      REVERB_MIN_DECAY_SEC,
      REVERB_MAX_DECAY_SEC,
      REVERB_DEFAULT_DECAY_SEC,
    );
    const preDelay = clampNumber(
      spec.params.preDelay,
      REVERB_MIN_PREDELAY_SEC,
      REVERB_MAX_PREDELAY_SEC,
      REVERB_DEFAULT_PREDELAY_SEC,
    );

    this.enabled = Boolean(spec.enabled);
    this.params = { mix, decay, preDelay };

    // Only assign/generate the impulse response when enabled (or when quantized decay changed)
    const qDecay = quantizeReverbDecay(decay);
    if ((this.enabled || this.appliedQuantizedDecay < 0) && qDecay !== this.appliedQuantizedDecay) {
      this.convolver.buffer = getOrCreateImpulseResponse(this.ctx, qDecay);
      this.appliedQuantizedDecay = qDecay;
      this.irGenerationCount++;
    }

    const dry = this.enabled ? 1 - mix * 0.45 : 1;
    const wet = this.enabled ? mix : 0;

    this.rampParam(this.preDelayNode.delayTime, preDelay, immediate);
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
      this.preDelayNode.disconnect();
      this.convolver.disconnect();
      this.output.disconnect();
    } catch {
      /* ignore */
    }
  }
}
