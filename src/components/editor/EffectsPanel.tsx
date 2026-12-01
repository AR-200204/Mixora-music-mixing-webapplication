import { useState } from 'react';
import {
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Timer,
  Waves,
} from 'lucide-react';
import type { EffectSpec, ProjectTrack } from '@/types/project';
import {
  createDefaultDelayEffect,
  createDefaultEqEffect,
  createDefaultReverbEffect,
  DELAY_MAX_FEEDBACK,
  DELAY_MAX_MIX,
  DELAY_MAX_TIME_SEC,
  DELAY_MIN_FEEDBACK,
  DELAY_MIN_MIX,
  DELAY_MIN_TIME_SEC,
  EQ_MAX_GAIN_DB,
  EQ_MAX_MID_FREQ_HZ,
  EQ_MIN_GAIN_DB,
  EQ_MIN_MID_FREQ_HZ,
  normalizeEffectChainSpecs,
  REVERB_MAX_DECAY_SEC,
  REVERB_MAX_MIX,
  REVERB_MAX_PREDELAY_SEC,
  REVERB_MIN_DECAY_SEC,
  REVERB_MIN_MIX,
  REVERB_MIN_PREDELAY_SEC,
  type DelayEffectSpec,
  type EqEffectSpec,
  type ReverbEffectSpec,
} from '@/audio-engine/effects';
import { Button } from '@/components/common/Button';
import { Badge } from '@/components/common/Badge';
import { Switch } from '@/components/common/Switch';

interface EffectsPanelProps {
  tracks: ProjectTrack[];
  masterEffects: EffectSpec[];
  onUpdateTrackEffects: (trackId: string, effects: EffectSpec[], label?: string) => void;
  onUpdateMasterEffects: (effects: EffectSpec[], label?: string) => void;
}

/**
 * Modular Audio Effects Rack Panel (Milestone M5).
 *
 * Allows configuring:
 * - Target Scope: Any individual Track (`Track 1`, `Track 2`, ...) or the `Master Bus`
 * - 3-Band Equalizer (EQ): Enable/Disable switch, Bass (120 Hz), Midrange gain + Mid frequency,
 *   Treble (8 kHz), and Reset button
 * - Reverb: Enable/Disable switch, Wet/Dry Mix, Decay Time (0.2s–6.0s), Pre-Delay, and Reset button
 * - Delay: Enable/Disable switch, Delay Time (0.05s–1.5s), Feedback (0%–85%), Wet/Dry Mix, and Reset button
 */
export function EffectsPanel({
  tracks,
  masterEffects,
  onUpdateTrackEffects,
  onUpdateMasterEffects,
}: EffectsPanelProps) {
  const [scope, setScope] = useState<string>('master');

  const activeTrack =
    scope === 'master'
      ? null
      : (tracks.find((t) => t.id === scope) ?? tracks[0] ?? null);

  const effectiveScope = activeTrack ? activeTrack.id : 'master';
  const rawEffects = activeTrack ? activeTrack.effects : masterEffects;
  const [eqSpec, reverbSpec, delaySpec] = normalizeEffectChainSpecs(rawEffects);

  const activeCount = [eqSpec, reverbSpec, delaySpec].filter((fx) => fx.enabled).length;

  const commitEffects = (
    nextEq: EqEffectSpec,
    nextReverb: ReverbEffectSpec,
    nextDelay: DelayEffectSpec,
    label?: string,
  ) => {
    const nextChain: EffectSpec[] = [nextEq, nextReverb, nextDelay];
    if (activeTrack) {
      onUpdateTrackEffects(activeTrack.id, nextChain, label);
    } else {
      onUpdateMasterEffects(nextChain, label);
    }
  };

  const handleResetEq = () => {
    commitEffects(
      { ...createDefaultEqEffect(eqSpec.id), enabled: eqSpec.enabled },
      reverbSpec,
      delaySpec,
      'Reset EQ',
    );
  };

  const handleResetReverb = () => {
    commitEffects(
      eqSpec,
      { ...createDefaultReverbEffect(reverbSpec.id), enabled: reverbSpec.enabled },
      delaySpec,
      'Reset Reverb',
    );
  };

  const handleResetDelay = () => {
    commitEffects(
      eqSpec,
      reverbSpec,
      { ...createDefaultDelayEffect(delaySpec.id), enabled: delaySpec.enabled },
      'Reset Delay',
    );
  };

  const formatSignedDb = (db: number) => `${db > 0 ? '+' : ''}${db.toFixed(1)} dB`;

  return (
    <section
      aria-label="Audio Effects Panel"
      data-testid="effects-panel"
      className="panel overflow-hidden"
    >
      {/* Header & Target Scope Selector */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/5 bg-ink-850/80 px-5 py-4">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-violet-500/15 text-violet-300 ring-1 ring-white/10">
            <SlidersHorizontal className="size-5" aria-hidden />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="font-display text-base font-semibold text-fg">
                Audio Effects Rack
              </h3>
              <Badge
                tone={activeCount > 0 ? 'cyan' : 'neutral'}
                data-testid="effects-active-count-badge"
              >
                {activeCount > 0 ? `${activeCount} active` : 'All bypassed'}
              </Badge>
            </div>
            <p className="mt-0.5 text-xs text-fg-subtle">
              Real-time Web Audio API processing · EQ, Reverb & Delay
            </p>
          </div>
        </div>

        {/* Scope Selector (Master Bus or Specific Track) */}
        <div className="flex items-center gap-2.5">
          <label
            htmlFor="effects-scope-select"
            className="text-xs font-medium text-fg-muted"
          >
            Effect Target
          </label>
          <select
            id="effects-scope-select"
            aria-label="Effect target scope"
            data-testid="effects-scope-select"
            value={effectiveScope}
            onChange={(e) => setScope(e.target.value)}
            className="h-9 rounded-xl border border-white/10 bg-ink-900/85 px-3 text-xs font-medium text-fg outline-none focus:border-violet-400"
          >
            <option value="master">Master Bus (Full Mix)</option>
            {tracks.map((track, idx) => (
              <option key={track.id} value={track.id}>
                Track {idx + 1}: {track.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* 3-Column Effect Modules Grid */}
      <div className="grid gap-5 p-5 lg:grid-cols-3">
        {/* 1. Three-Band Equalizer (EQ) */}
        <div
          data-testid="effect-card-eq"
          className="flex flex-col justify-between rounded-2xl border border-white/10 bg-ink-900/60 p-4"
        >
          <div>
            <div className="flex items-center justify-between gap-2 border-b border-white/5 pb-3">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="size-4 text-violet-300" aria-hidden />
                <div>
                  <h4 className="font-display text-sm font-semibold text-fg">
                    3-Band Equalizer
                  </h4>
                  <p className="text-[11px] text-fg-subtle">Bass · Mid · Treble</p>
                </div>
              </div>
              <div data-testid="eq-enable-wrapper">
                <Switch
                  checked={eqSpec.enabled}
                  onChange={(enabled) =>
                    commitEffects(
                      { ...eqSpec, enabled },
                      reverbSpec,
                      delaySpec,
                      enabled ? 'Enable EQ' : 'Disable EQ',
                    )
                  }
                  label="Enable EQ"
                  hideLabel
                />
              </div>
            </div>

            <div className="mt-4 space-y-3.5">
              {/* Bass (Low Shelf 120 Hz) */}
              <div>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-fg-muted">Bass (120 Hz)</span>
                  <span
                    data-testid="eq-low-value"
                    className="font-mono text-[11px] text-cyan-200"
                  >
                    {formatSignedDb(eqSpec.params.low)}
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="EQ Bass gain"
                  data-testid="eq-low-slider"
                  min={EQ_MIN_GAIN_DB}
                  max={EQ_MAX_GAIN_DB}
                  step={0.5}
                  value={eqSpec.params.low}
                  onChange={(e) =>
                    commitEffects(
                      {
                        ...eqSpec,
                        params: { ...eqSpec.params, low: Number(e.target.value) },
                      },
                      reverbSpec,
                      delaySpec,
                    )
                  }
                  className="mt-1.5 h-1.5 w-full cursor-pointer accent-violet-400"
                />
              </div>

              {/* Midrange Gain */}
              <div>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-fg-muted">
                    Mid ({Math.round(eqSpec.params.midFreq)} Hz)
                  </span>
                  <span
                    data-testid="eq-mid-value"
                    className="font-mono text-[11px] text-cyan-200"
                  >
                    {formatSignedDb(eqSpec.params.mid)}
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="EQ Midrange gain"
                  data-testid="eq-mid-slider"
                  min={EQ_MIN_GAIN_DB}
                  max={EQ_MAX_GAIN_DB}
                  step={0.5}
                  value={eqSpec.params.mid}
                  onChange={(e) =>
                    commitEffects(
                      {
                        ...eqSpec,
                        params: { ...eqSpec.params, mid: Number(e.target.value) },
                      },
                      reverbSpec,
                      delaySpec,
                    )
                  }
                  className="mt-1.5 h-1.5 w-full cursor-pointer accent-violet-400"
                />
              </div>

              {/* Midrange Center Frequency */}
              <div>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-fg-muted">Mid Frequency</span>
                  <span
                    data-testid="eq-midfreq-value"
                    className="font-mono text-[11px] text-fg-subtle"
                  >
                    {Math.round(eqSpec.params.midFreq)} Hz
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="EQ Midrange frequency"
                  data-testid="eq-midfreq-slider"
                  min={EQ_MIN_MID_FREQ_HZ}
                  max={EQ_MAX_MID_FREQ_HZ}
                  step={50}
                  value={eqSpec.params.midFreq}
                  onChange={(e) =>
                    commitEffects(
                      {
                        ...eqSpec,
                        params: { ...eqSpec.params, midFreq: Number(e.target.value) },
                      },
                      reverbSpec,
                      delaySpec,
                    )
                  }
                  className="mt-1.5 h-1.5 w-full cursor-pointer accent-violet-400"
                />
              </div>

              {/* Treble (High Shelf 8 kHz) */}
              <div>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-fg-muted">Treble (8 kHz)</span>
                  <span
                    data-testid="eq-high-value"
                    className="font-mono text-[11px] text-cyan-200"
                  >
                    {formatSignedDb(eqSpec.params.high)}
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="EQ Treble gain"
                  data-testid="eq-high-slider"
                  min={EQ_MIN_GAIN_DB}
                  max={EQ_MAX_GAIN_DB}
                  step={0.5}
                  value={eqSpec.params.high}
                  onChange={(e) =>
                    commitEffects(
                      {
                        ...eqSpec,
                        params: { ...eqSpec.params, high: Number(e.target.value) },
                      },
                      reverbSpec,
                      delaySpec,
                    )
                  }
                  className="mt-1.5 h-1.5 w-full cursor-pointer accent-violet-400"
                />
              </div>
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between border-t border-white/5 pt-3">
            <span className="text-[11px] text-fg-subtle">
              {eqSpec.enabled ? 'Active' : 'Bypassed'}
            </span>
            <Button
              size="sm"
              variant="ghost"
              data-testid="eq-reset-button"
              leftIcon={<RotateCcw className="size-3.5" />}
              onClick={handleResetEq}
            >
              Reset EQ
            </Button>
          </div>
        </div>

        {/* 2. Reverb */}
        <div
          data-testid="effect-card-reverb"
          className="flex flex-col justify-between rounded-2xl border border-white/10 bg-ink-900/60 p-4"
        >
          <div>
            <div className="flex items-center justify-between gap-2 border-b border-white/5 pb-3">
              <div className="flex items-center gap-2">
                <Sparkles className="size-4 text-cyan-300" aria-hidden />
                <div>
                  <h4 className="font-display text-sm font-semibold text-fg">
                    Space Reverb
                  </h4>
                  <p className="text-[11px] text-fg-subtle">Ambience & Room Decay</p>
                </div>
              </div>
              <div data-testid="reverb-enable-wrapper">
                <Switch
                  checked={reverbSpec.enabled}
                  onChange={(enabled) =>
                    commitEffects(
                      eqSpec,
                      { ...reverbSpec, enabled },
                      delaySpec,
                      enabled ? 'Enable Reverb' : 'Disable Reverb',
                    )
                  }
                  label="Enable Reverb"
                  hideLabel
                />
              </div>
            </div>

            <div className="mt-4 space-y-3.5">
              {/* Wet/Dry Mix */}
              <div>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-fg-muted">Wet / Dry Mix</span>
                  <span
                    data-testid="reverb-mix-value"
                    className="font-mono text-[11px] text-cyan-200"
                  >
                    {Math.round(reverbSpec.params.mix * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="Reverb wet/dry mix"
                  data-testid="reverb-mix-slider"
                  min={REVERB_MIN_MIX}
                  max={REVERB_MAX_MIX}
                  step={0.01}
                  value={reverbSpec.params.mix}
                  onChange={(e) =>
                    commitEffects(
                      eqSpec,
                      {
                        ...reverbSpec,
                        params: { ...reverbSpec.params, mix: Number(e.target.value) },
                      },
                      delaySpec,
                    )
                  }
                  className="mt-1.5 h-1.5 w-full cursor-pointer accent-cyan-300"
                />
              </div>

              {/* Decay Time */}
              <div>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-fg-muted">Decay Time</span>
                  <span
                    data-testid="reverb-decay-value"
                    className="font-mono text-[11px] text-cyan-200"
                  >
                    {reverbSpec.params.decay.toFixed(1)}s
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="Reverb decay time"
                  data-testid="reverb-decay-slider"
                  min={REVERB_MIN_DECAY_SEC}
                  max={REVERB_MAX_DECAY_SEC}
                  step={0.1}
                  value={reverbSpec.params.decay}
                  onChange={(e) =>
                    commitEffects(
                      eqSpec,
                      {
                        ...reverbSpec,
                        params: { ...reverbSpec.params, decay: Number(e.target.value) },
                      },
                      delaySpec,
                    )
                  }
                  className="mt-1.5 h-1.5 w-full cursor-pointer accent-cyan-300"
                />
              </div>

              {/* Pre-Delay */}
              <div>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-fg-muted">Pre-Delay</span>
                  <span
                    data-testid="reverb-predelay-value"
                    className="font-mono text-[11px] text-fg-subtle"
                  >
                    {Math.round(reverbSpec.params.preDelay * 1000)} ms
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="Reverb pre-delay"
                  data-testid="reverb-predelay-slider"
                  min={REVERB_MIN_PREDELAY_SEC}
                  max={REVERB_MAX_PREDELAY_SEC}
                  step={0.005}
                  value={reverbSpec.params.preDelay}
                  onChange={(e) =>
                    commitEffects(
                      eqSpec,
                      {
                        ...reverbSpec,
                        params: {
                          ...reverbSpec.params,
                          preDelay: Number(e.target.value),
                        },
                      },
                      delaySpec,
                    )
                  }
                  className="mt-1.5 h-1.5 w-full cursor-pointer accent-cyan-300"
                />
              </div>
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between border-t border-white/5 pt-3">
            <span className="text-[11px] text-fg-subtle">
              {reverbSpec.enabled ? 'Active' : 'Bypassed'}
            </span>
            <Button
              size="sm"
              variant="ghost"
              data-testid="reverb-reset-button"
              leftIcon={<RotateCcw className="size-3.5" />}
              onClick={handleResetReverb}
            >
              Reset Reverb
            </Button>
          </div>
        </div>

        {/* 3. Echo Delay */}
        <div
          data-testid="effect-card-delay"
          className="flex flex-col justify-between rounded-2xl border border-white/10 bg-ink-900/60 p-4"
        >
          <div>
            <div className="flex items-center justify-between gap-2 border-b border-white/5 pb-3">
              <div className="flex items-center gap-2">
                <Waves className="size-4 text-blue-300" aria-hidden />
                <div>
                  <h4 className="font-display text-sm font-semibold text-fg">
                    Stereo Delay
                  </h4>
                  <p className="text-[11px] text-fg-subtle">Echo Time & Feedback</p>
                </div>
              </div>
              <div data-testid="delay-enable-wrapper">
                <Switch
                  checked={delaySpec.enabled}
                  onChange={(enabled) =>
                    commitEffects(
                      eqSpec,
                      reverbSpec,
                      { ...delaySpec, enabled },
                      enabled ? 'Enable Delay' : 'Disable Delay',
                    )
                  }
                  label="Enable Delay"
                  hideLabel
                />
              </div>
            </div>

            <div className="mt-4 space-y-3.5">
              {/* Delay Time */}
              <div>
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1 font-medium text-fg-muted">
                    <Timer className="size-3.5" aria-hidden /> Delay Time
                  </span>
                  <span
                    data-testid="delay-time-value"
                    className="font-mono text-[11px] text-cyan-200"
                  >
                    {Math.round(delaySpec.params.time * 1000)} ms (
                    {delaySpec.params.time.toFixed(2)}s)
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="Delay time"
                  data-testid="delay-time-slider"
                  min={DELAY_MIN_TIME_SEC}
                  max={DELAY_MAX_TIME_SEC}
                  step={0.01}
                  value={delaySpec.params.time}
                  onChange={(e) =>
                    commitEffects(eqSpec, reverbSpec, {
                      ...delaySpec,
                      params: { ...delaySpec.params, time: Number(e.target.value) },
                    })
                  }
                  className="mt-1.5 h-1.5 w-full cursor-pointer accent-blue-400"
                />
              </div>

              {/* Feedback (capped at 85% to prevent runaway loop) */}
              <div>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-fg-muted">
                    Feedback (max 85%)
                  </span>
                  <span
                    data-testid="delay-feedback-value"
                    className="font-mono text-[11px] text-cyan-200"
                  >
                    {Math.round(delaySpec.params.feedback * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="Delay feedback"
                  data-testid="delay-feedback-slider"
                  min={DELAY_MIN_FEEDBACK}
                  max={DELAY_MAX_FEEDBACK}
                  step={0.01}
                  value={delaySpec.params.feedback}
                  onChange={(e) =>
                    commitEffects(eqSpec, reverbSpec, {
                      ...delaySpec,
                      params: {
                        ...delaySpec.params,
                        feedback: Number(e.target.value),
                      },
                    })
                  }
                  className="mt-1.5 h-1.5 w-full cursor-pointer accent-blue-400"
                />
              </div>

              {/* Wet/Dry Mix */}
              <div>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-fg-muted">Wet / Dry Mix</span>
                  <span
                    data-testid="delay-mix-value"
                    className="font-mono text-[11px] text-cyan-200"
                  >
                    {Math.round(delaySpec.params.mix * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="Delay wet/dry mix"
                  data-testid="delay-mix-slider"
                  min={DELAY_MIN_MIX}
                  max={DELAY_MAX_MIX}
                  step={0.01}
                  value={delaySpec.params.mix}
                  onChange={(e) =>
                    commitEffects(eqSpec, reverbSpec, {
                      ...delaySpec,
                      params: { ...delaySpec.params, mix: Number(e.target.value) },
                    })
                  }
                  className="mt-1.5 h-1.5 w-full cursor-pointer accent-blue-400"
                />
              </div>
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between border-t border-white/5 pt-3">
            <span className="text-[11px] text-fg-subtle">
              {delaySpec.enabled ? 'Active' : 'Bypassed'}
            </span>
            <Button
              size="sm"
              variant="ghost"
              data-testid="delay-reset-button"
              leftIcon={<RotateCcw className="size-3.5" />}
              onClick={handleResetDelay}
            >
              Reset Delay
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
