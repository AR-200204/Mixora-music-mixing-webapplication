import { PARAM_SMOOTHING_SEC } from '@/audio-engine/TrackNode';
import {
  clampNumber,
  EQ_DEFAULT_MID_FREQ_HZ,
  EQ_HIGH_FREQ_HZ,
  EQ_LOW_FREQ_HZ,
  EQ_MAX_GAIN_DB,
  EQ_MAX_MID_FREQ_HZ,
  EQ_MIN_GAIN_DB,
  EQ_MIN_MID_FREQ_HZ,
  type EqEffectSpec,
} from './effectDefaults';

/**
 * Three-Band Equalizer Node (`lowshelf` -> `peaking` -> `highshelf`).
 *
 * Uses three Web Audio API `BiquadFilterNode`s in series.
 * When `enabled === false`, all three filter gains are smoothly ramped to `0 dB`
 * (unity gain across all frequencies) so toggling EQ on/off never causes clicks
 * or requires rewiring active audio connections.
 */
export class EqEffectNode {
  readonly input: BiquadFilterNode;
  readonly output: BiquadFilterNode;
  readonly lowFilter: BiquadFilterNode;
  readonly midFilter: BiquadFilterNode;
  readonly highFilter: BiquadFilterNode;

  private readonly ctx: BaseAudioContext;
  private enabled = false;
  private params: EqEffectSpec['params'] = {
    low: 0,
    mid: 0,
    midFreq: EQ_DEFAULT_MID_FREQ_HZ,
    high: 0,
  };
  private disposed = false;

  constructor(ctx: BaseAudioContext, initialSpec?: EqEffectSpec) {
    this.ctx = ctx;

    this.lowFilter = ctx.createBiquadFilter();
    this.lowFilter.type = 'lowshelf';
    this.lowFilter.frequency.value = EQ_LOW_FREQ_HZ;
    this.lowFilter.gain.value = 0;

    this.midFilter = ctx.createBiquadFilter();
    this.midFilter.type = 'peaking';
    this.midFilter.frequency.value = EQ_DEFAULT_MID_FREQ_HZ;
    this.midFilter.Q.value = 1.0;
    this.midFilter.gain.value = 0;

    this.highFilter = ctx.createBiquadFilter();
    this.highFilter.type = 'highshelf';
    this.highFilter.frequency.value = EQ_HIGH_FREQ_HZ;
    this.highFilter.gain.value = 0;

    this.lowFilter.connect(this.midFilter);
    this.midFilter.connect(this.highFilter);

    this.input = this.lowFilter;
    this.output = this.highFilter;

    if (initialSpec) {
      this.apply(initialSpec, true);
    }
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  get currentParams(): Readonly<EqEffectSpec['params']> {
    return this.params;
  }

  /**
   * Updates EQ enable state and band gains (`low`, `mid`, `midFreq`, `high`).
   */
  apply(spec: Pick<EqEffectSpec, 'enabled' | 'params'>, immediate = false): void {
    if (this.disposed) return;

    const low = clampNumber(spec.params.low, EQ_MIN_GAIN_DB, EQ_MAX_GAIN_DB, 0);
    const mid = clampNumber(spec.params.mid, EQ_MIN_GAIN_DB, EQ_MAX_GAIN_DB, 0);
    const midFreq = clampNumber(
      spec.params.midFreq,
      EQ_MIN_MID_FREQ_HZ,
      EQ_MAX_MID_FREQ_HZ,
      EQ_DEFAULT_MID_FREQ_HZ,
    );
    const high = clampNumber(spec.params.high, EQ_MIN_GAIN_DB, EQ_MAX_GAIN_DB, 0);

    this.enabled = Boolean(spec.enabled);
    this.params = { low, mid, midFreq, high };

    const effectiveLow = this.enabled ? low : 0;
    const effectiveMid = this.enabled ? mid : 0;
    const effectiveHigh = this.enabled ? high : 0;

    this.rampParam(this.lowFilter.gain, effectiveLow, immediate);
    this.rampParam(this.midFilter.gain, effectiveMid, immediate);
    this.rampParam(this.midFilter.frequency, midFreq, immediate);
    this.rampParam(this.highFilter.gain, effectiveHigh, immediate);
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
      this.lowFilter.disconnect();
      this.midFilter.disconnect();
      this.highFilter.disconnect();
    } catch {
      /* ignore */
    }
  }
}
