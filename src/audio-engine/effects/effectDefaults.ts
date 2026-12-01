import { createId } from '@/lib/id';
import type { EffectSpec } from '@/types/project';

export type EqEffectSpec = Extract<EffectSpec, { type: 'eq' }>;
export type ReverbEffectSpec = Extract<EffectSpec, { type: 'reverb' }>;
export type DelayEffectSpec = Extract<EffectSpec, { type: 'delay' }>;

/** Sensible frequency centers and gain limits for the 3-band EQ. */
export const EQ_LOW_FREQ_HZ = 120;
export const EQ_DEFAULT_MID_FREQ_HZ = 1000;
export const EQ_MIN_MID_FREQ_HZ = 250;
export const EQ_MAX_MID_FREQ_HZ = 4000;
export const EQ_HIGH_FREQ_HZ = 8000;
export const EQ_MIN_GAIN_DB = -15;
export const EQ_MAX_GAIN_DB = 15;

/** Sensible limits for Reverb. */
export const REVERB_MIN_MIX = 0;
export const REVERB_MAX_MIX = 1;
export const REVERB_DEFAULT_MIX = 0.25;
export const REVERB_MIN_DECAY_SEC = 0.2;
export const REVERB_MAX_DECAY_SEC = 6.0;
export const REVERB_DEFAULT_DECAY_SEC = 1.8;
export const REVERB_MIN_PREDELAY_SEC = 0;
export const REVERB_MAX_PREDELAY_SEC = 0.2;
export const REVERB_DEFAULT_PREDELAY_SEC = 0.02;

/** Sensible limits for Delay (feedback capped at 0.85 to prevent runaway oscillation). */
export const DELAY_MIN_TIME_SEC = 0.05;
export const DELAY_MAX_TIME_SEC = 1.5;
export const DELAY_DEFAULT_TIME_SEC = 0.35;
export const DELAY_MIN_FEEDBACK = 0;
export const DELAY_MAX_FEEDBACK = 0.85;
export const DELAY_DEFAULT_FEEDBACK = 0.35;
export const DELAY_MIN_MIX = 0;
export const DELAY_MAX_MIX = 1;
export const DELAY_DEFAULT_MIX = 0.25;

export function clampNumber(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

export function createDefaultEqEffect(id = createId('fx_eq')): EqEffectSpec {
  return {
    id,
    type: 'eq',
    enabled: false,
    params: {
      low: 0,
      mid: 0,
      midFreq: EQ_DEFAULT_MID_FREQ_HZ,
      high: 0,
    },
  };
}

export function createDefaultReverbEffect(id = createId('fx_rev')): ReverbEffectSpec {
  return {
    id,
    type: 'reverb',
    enabled: false,
    params: {
      mix: REVERB_DEFAULT_MIX,
      decay: REVERB_DEFAULT_DECAY_SEC,
      preDelay: REVERB_DEFAULT_PREDELAY_SEC,
    },
  };
}

export function createDefaultDelayEffect(id = createId('fx_dly')): DelayEffectSpec {
  return {
    id,
    type: 'delay',
    enabled: false,
    params: {
      time: DELAY_DEFAULT_TIME_SEC,
      feedback: DELAY_DEFAULT_FEEDBACK,
      mix: DELAY_DEFAULT_MIX,
    },
  };
}

/**
 * Ensures an `EffectSpec[]` array contains properly clamped EQ, Reverb, and Delay
 * specs in canonical order (`['eq', 'reverb', 'delay']`).
 */
export function normalizeEffectChainSpecs(effects: readonly EffectSpec[] | undefined): [
  EqEffectSpec,
  ReverbEffectSpec,
  DelayEffectSpec,
] {
  const list = Array.isArray(effects) ? effects : [];
  const existingEq = list.find((e): e is EqEffectSpec => e.type === 'eq');
  const existingRev = list.find((e): e is ReverbEffectSpec => e.type === 'reverb');
  const existingDly = list.find((e): e is DelayEffectSpec => e.type === 'delay');

  const eq: EqEffectSpec = existingEq
    ? {
        id: existingEq.id || createId('fx_eq'),
        type: 'eq',
        enabled: Boolean(existingEq.enabled),
        params: {
          low: clampNumber(existingEq.params?.low, EQ_MIN_GAIN_DB, EQ_MAX_GAIN_DB, 0),
          mid: clampNumber(existingEq.params?.mid, EQ_MIN_GAIN_DB, EQ_MAX_GAIN_DB, 0),
          midFreq: clampNumber(
            existingEq.params?.midFreq,
            EQ_MIN_MID_FREQ_HZ,
            EQ_MAX_MID_FREQ_HZ,
            EQ_DEFAULT_MID_FREQ_HZ,
          ),
          high: clampNumber(existingEq.params?.high, EQ_MIN_GAIN_DB, EQ_MAX_GAIN_DB, 0),
        },
      }
    : createDefaultEqEffect();

  const reverb: ReverbEffectSpec = existingRev
    ? {
        id: existingRev.id || createId('fx_rev'),
        type: 'reverb',
        enabled: Boolean(existingRev.enabled),
        params: {
          mix: clampNumber(existingRev.params?.mix, REVERB_MIN_MIX, REVERB_MAX_MIX, REVERB_DEFAULT_MIX),
          decay: clampNumber(
            existingRev.params?.decay,
            REVERB_MIN_DECAY_SEC,
            REVERB_MAX_DECAY_SEC,
            REVERB_DEFAULT_DECAY_SEC,
          ),
          preDelay: clampNumber(
            existingRev.params?.preDelay,
            REVERB_MIN_PREDELAY_SEC,
            REVERB_MAX_PREDELAY_SEC,
            REVERB_DEFAULT_PREDELAY_SEC,
          ),
        },
      }
    : createDefaultReverbEffect();

  const delay: DelayEffectSpec = existingDly
    ? {
        id: existingDly.id || createId('fx_dly'),
        type: 'delay',
        enabled: Boolean(existingDly.enabled),
        params: {
          time: clampNumber(
            existingDly.params?.time,
            DELAY_MIN_TIME_SEC,
            DELAY_MAX_TIME_SEC,
            DELAY_DEFAULT_TIME_SEC,
          ),
          feedback: clampNumber(
            existingDly.params?.feedback,
            DELAY_MIN_FEEDBACK,
            DELAY_MAX_FEEDBACK,
            DELAY_DEFAULT_FEEDBACK,
          ),
          mix: clampNumber(existingDly.params?.mix, DELAY_MIN_MIX, DELAY_MAX_MIX, DELAY_DEFAULT_MIX),
        },
      }
    : createDefaultDelayEffect();

  return [eq, reverb, delay];
}
