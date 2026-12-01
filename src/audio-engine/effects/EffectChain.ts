import type { EffectSpec } from '@/types/project';
import { normalizeEffectChainSpecs } from './effectDefaults';
import { EqEffectNode } from './EqEffectNode';
import { ReverbEffectNode } from './ReverbEffectNode';
import { DelayEffectNode } from './DelayEffectNode';

/**
 * Reusable Effect Chain (`input -> EQ -> Delay -> Reverb -> output`) that can be
 * mounted on any individual track (`TrackNode`) or on the master bus (`AudioEngine`).
 *
 * Updates all parameters in place via smooth AudioParam ramps without creating
 * duplicate connections or audio nodes.
 */
export class EffectChain {
  readonly eq: EqEffectNode;
  readonly delay: DelayEffectNode;
  readonly reverb: ReverbEffectNode;
  readonly input: AudioNode;
  readonly output: AudioNode;

  private disposed = false;

  constructor(ctx: BaseAudioContext, initialEffects?: readonly EffectSpec[]) {
    const [eqSpec, reverbSpec, delaySpec] = normalizeEffectChainSpecs(initialEffects);

    this.eq = new EqEffectNode(ctx, eqSpec);
    this.delay = new DelayEffectNode(ctx, delaySpec);
    this.reverb = new ReverbEffectNode(ctx, reverbSpec);

    // Connect EQ -> Delay -> Reverb in series once
    this.eq.output.connect(this.delay.input);
    this.delay.output.connect(this.reverb.input);

    this.input = this.eq.input;
    this.output = this.reverb.output;
  }

  /**
   * Applies updated effect configurations (`EffectSpec[]`) smoothly without
   * rebuilding nodes or reconnecting the audio graph.
   */
  setEffects(effects: readonly EffectSpec[] | undefined, immediate = false): void {
    if (this.disposed) return;
    const [eqSpec, reverbSpec, delaySpec] = normalizeEffectChainSpecs(effects);
    this.eq.apply(eqSpec, immediate);
    this.delay.apply(delaySpec, immediate);
    this.reverb.apply(reverbSpec, immediate);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.eq.dispose();
    this.delay.dispose();
    this.reverb.dispose();
  }
}
