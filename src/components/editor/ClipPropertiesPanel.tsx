import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  Gauge,
  Magnet,
  Scissors,
  Sliders,
  Trash2,
} from 'lucide-react';
import type {
  AudioAssetRecord,
  FadeCurve,
  ProjectClip,
  ProjectTrack,
} from '@/types/project';
import { Button } from '@/components/common/Button';
import { Badge } from '@/components/common/Badge';
import { formatGainDb } from '@/audio-engine/mixMath';
import { formatTimecode } from '@/lib/format';
import { formatBpm, getEffectiveAssetBpm } from '@/audio/bpmDetector';
import {
  assessBpmCompatibility,
  getClipPreservePitch,
  getClipTempoRatio,
  MAX_TEMPO_RATIO,
  MIN_TEMPO_RATIO,
} from '@/lib/beatGrid';
import {
  getClipSourceBounds,
  type ClipPropertyPatch,
  type ClipTempoPatch,
  validateAndUpdateClipProperties,
} from '@/lib/timelineEditing';

interface ClipPropertiesPanelProps {
  clip: ProjectClip | null;
  asset: AudioAssetRecord | undefined;
  tracks: ProjectTrack[];
  projectBpm: number;
  canSplit: boolean;
  onApplyPatch: (clipId: string, patch: ClipPropertyPatch) => { valid: boolean; error?: string };
  onUpdateClipTempo: (clipId: string, patch: ClipTempoPatch, historyLabel?: string) => void;
  onAlignClipToBeat: (clipId: string) => void;
  onSplitClip: () => void;
  onDeleteClip: (clipId: string) => void;
}

const FADE_CURVE_LABELS: Record<FadeCurve, string> = {
  linear: 'Linear',
  equalPower: 'Equal-Power (Smooth)',
  exponential: 'Exponential',
};

/**
 * Clip Properties Panel (Milestones M4–M5).
 *
 * Displays and allows editing of the selected clip's:
 * - Clip name
 * - Target track
 * - Start position (`timelineStart`)
 * - Source start (`offset`)
 * - Source end (`offset + duration`)
 * - Clip duration (read-only derived from `sourceEnd - sourceStart`)
 * - Clip volume (`gain`)
 * - Fade-in duration & curve shape (`linear` | `equalPower` | `exponential`)
 * - Fade-out duration & curve shape (`linear` | `equalPower` | `exponential`)
 */
export function ClipPropertiesPanel({
  clip,
  asset,
  tracks,
  projectBpm,
  canSplit,
  onApplyPatch,
  onUpdateClipTempo,
  onAlignClipToBeat,
  onSplitClip,
  onDeleteClip,
}: ClipPropertiesPanelProps) {
  const [name, setName] = useState('');
  const [trackId, setTrackId] = useState('');
  const [timelineStart, setTimelineStart] = useState('0');
  const [sourceStart, setSourceStart] = useState('0');
  const [sourceEnd, setSourceEnd] = useState('0');
  const [gain, setGain] = useState('1');
  const [fadeIn, setFadeIn] = useState('0');
  const [fadeInCurve, setFadeInCurve] = useState<FadeCurve>('linear');
  const [fadeOut, setFadeOut] = useState('0');
  const [fadeOutCurve, setFadeOutCurve] = useState<FadeCurve>('linear');
  const [error, setError] = useState<string | null>(null);
  const [savedFeedback, setSavedFeedback] = useState(false);

  // Sync local form fields whenever the selected clip or its geometry changes
  useEffect(() => {
    if (!clip) {
      setError(null);
      return;
    }
    const bounds = getClipSourceBounds(clip);
    setName(clip.name);
    setTrackId(clip.trackId);
    setTimelineStart(String(clip.start));
    setSourceStart(String(bounds.sourceStart));
    setSourceEnd(String(bounds.sourceEnd));
    setGain(String(clip.gain));
    setFadeIn(String(clip.fadeIn.duration));
    setFadeInCurve(clip.fadeIn.curve);
    setFadeOut(String(clip.fadeOut.duration));
    setFadeOutCurve(clip.fadeOut.curve);
    setError(null);
  }, [
    clip?.id,
    clip?.name,
    clip?.trackId,
    clip?.start,
    clip?.offset,
    clip?.duration,
    clip?.gain,
    clip?.fadeIn.duration,
    clip?.fadeIn.curve,
    clip?.fadeOut.duration,
    clip?.fadeOut.curve,
    clip,
  ]);

  if (!clip) {
    return (
      <section
        aria-label="Clip Properties"
        data-testid="clip-properties-empty"
        className="panel flex items-center justify-between gap-4 px-5 py-4"
      >
        <div className="flex items-center gap-3">
          <div className="flex size-9 items-center justify-center rounded-xl bg-white/[0.04] text-fg-subtle ring-1 ring-white/10">
            <Sliders className="size-4" aria-hidden />
          </div>
          <div>
            <h3 className="font-display text-sm font-semibold text-fg">
              Clip Properties & Fades Inspector
            </h3>
            <p className="text-xs text-fg-subtle">
              Click any audio clip on the timeline above to adjust its timing, trim offsets, volume, fade-in, fade-out, and fade curve shapes.
            </p>
          </div>
        </div>
      </section>
    );
  }

  const assetDuration = asset?.durationSec ?? clip.offset + clip.duration;
  const clipRatio = getClipTempoRatio(clip);
  const clipPreservePitch = getClipPreservePitch(clip);
  const clipSynced = Boolean(clip.syncToProjectBpm);
  const assetBpm = asset ? getEffectiveAssetBpm(asset) : null;
  const bpmCompat = assessBpmCompatibility(assetBpm, projectBpm);
  const parsedSourceStart = Number.parseFloat(sourceStart);
  const parsedSourceEnd = Number.parseFloat(sourceEnd);
  const previewDuration =
    Number.isFinite(parsedSourceStart) &&
    Number.isFinite(parsedSourceEnd) &&
    parsedSourceEnd > parsedSourceStart
      ? Math.round(((parsedSourceEnd - parsedSourceStart) / clipRatio) * 1000) / 1000
      : clip.duration;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSavedFeedback(false);

    const patch: ClipPropertyPatch = {
      name,
      trackId,
      timelineStart: Number.parseFloat(timelineStart),
      sourceStart: Number.parseFloat(sourceStart),
      sourceEnd: Number.parseFloat(sourceEnd),
      gain: Number.parseFloat(gain),
      fadeInDuration: Number.parseFloat(fadeIn),
      fadeInCurve,
      fadeOutDuration: Number.parseFloat(fadeOut),
      fadeOutCurve,
    };

    const precheck = validateAndUpdateClipProperties(clip, patch, assetDuration);
    if (!precheck.valid) {
      setError(precheck.error ?? 'Invalid clip properties.');
      return;
    }

    const result = onApplyPatch(clip.id, patch);
    if (!result.valid) {
      setError(result.error ?? 'Invalid clip properties.');
      return;
    }

    setSavedFeedback(true);
    window.setTimeout(() => setSavedFeedback(false), 1600);
  };

  return (
    <section
      aria-label="Clip Properties"
      data-testid="clip-properties-panel"
      className="panel overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/5 bg-ink-850/80 px-5 py-3.5">
        <div className="flex items-center gap-2.5">
          <Sliders className="size-4 text-violet-300" aria-hidden />
          <h3 className="font-display text-sm font-semibold text-fg">
            Clip Properties & Fade Controls
          </h3>
          <Badge tone="violet" data-testid="inspector-clip-duration-badge">
            Duration: {previewDuration.toFixed(2)}s ({formatTimecode(previewDuration)})
          </Badge>
          {asset && (
            <span className="text-xs text-fg-subtle">
              Source file: {asset.fileName} ({asset.durationSec.toFixed(2)}s)
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            data-testid="clip-prop-align-beat"
            title="Align this clip's first detected beat to the nearest beat-grid line"
            leftIcon={<Magnet className="size-3.5" />}
            onClick={() => onAlignClipToBeat(clip.id)}
          >
            Align to Beat
          </Button>
          <Button
            size="sm"
            variant="secondary"
            data-testid="inspector-split-clip"
            disabled={!canSplit}
            title={
              canSplit
                ? 'Split selected clip at current playhead position'
                : 'Position the playhead inside the selected clip to split it'
            }
            leftIcon={<Scissors className="size-3.5" />}
            onClick={onSplitClip}
          >
            Split at Playhead
          </Button>
          <Button
            size="sm"
            variant="danger"
            data-testid="inspector-delete-clip"
            title="Delete selected clip from timeline (keeps audio file in library)"
            leftIcon={<Trash2 className="size-3.5" />}
            onClick={() => onDeleteClip(clip.id)}
          >
            Delete Clip
          </Button>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="p-5" noValidate>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {/* Clip Name */}
          <label className="block">
            <span className="block text-xs font-medium text-fg-muted">Clip Name</span>
            <input
              type="text"
              aria-label="Clip name"
              data-testid="clip-prop-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1 h-9 w-full rounded-xl border border-white/10 bg-ink-900/80 px-3 text-xs text-fg outline-none focus:border-violet-400"
            />
          </label>

          {/* Track assignment */}
          <label className="block">
            <span className="block text-xs font-medium text-fg-muted">Track</span>
            <select
              aria-label="Clip track"
              data-testid="clip-prop-track"
              value={trackId}
              onChange={(e) => setTrackId(e.target.value)}
              className="mt-1 h-9 w-full rounded-xl border border-white/10 bg-ink-900/80 px-3 text-xs text-fg outline-none focus:border-violet-400"
            >
              {tracks.map((t, idx) => (
                <option key={t.id} value={t.id}>
                  {idx + 1}. {t.name}
                </option>
              ))}
            </select>
          </label>

          {/* Timeline Start Position */}
          <label className="block">
            <span className="block text-xs font-medium text-fg-muted">
              Start Position (s)
            </span>
            <input
              type="number"
              step="0.05"
              min="0"
              aria-label="Clip start position"
              data-testid="clip-prop-start"
              value={timelineStart}
              onChange={(e) => setTimelineStart(e.target.value)}
              className="mt-1 h-9 w-full rounded-xl border border-white/10 bg-ink-900/80 px-3 font-mono text-xs text-fg outline-none focus:border-violet-400"
            />
          </label>

          {/* Clip Duration (computed read-only field) */}
          <label className="block">
            <span className="block text-xs font-medium text-fg-muted">
              Clip Duration (s)
            </span>
            <input
              type="text"
              readOnly
              aria-label="Clip duration"
              data-testid="clip-prop-duration"
              value={`${previewDuration.toFixed(2)}s`}
              className="mt-1 h-9 w-full cursor-default rounded-xl border border-white/5 bg-ink-950/60 px-3 font-mono text-xs text-fg-subtle outline-none"
            />
          </label>

          {/* Source Start (trim left) */}
          <label className="block">
            <span className="block text-xs font-medium text-fg-muted">
              Source Start (s)
            </span>
            <input
              type="number"
              step="0.05"
              min="0"
              aria-label="Clip source start"
              data-testid="clip-prop-source-start"
              value={sourceStart}
              onChange={(e) => setSourceStart(e.target.value)}
              className="mt-1 h-9 w-full rounded-xl border border-white/10 bg-ink-900/80 px-3 font-mono text-xs text-fg outline-none focus:border-violet-400"
            />
          </label>

          {/* Source End (trim right) */}
          <label className="block">
            <span className="block text-xs font-medium text-fg-muted">
              Source End (s)
            </span>
            <input
              type="number"
              step="0.05"
              min="0.1"
              max={assetDuration}
              aria-label="Clip source end"
              data-testid="clip-prop-source-end"
              value={sourceEnd}
              onChange={(e) => setSourceEnd(e.target.value)}
              className="mt-1 h-9 w-full rounded-xl border border-white/10 bg-ink-900/80 px-3 font-mono text-xs text-fg outline-none focus:border-violet-400"
            />
          </label>

          {/* Clip Volume */}
          <label className="block">
            <span className="flex items-center justify-between text-xs font-medium text-fg-muted">
              <span>Clip Volume (0–2.0)</span>
              <span className="font-mono text-[11px] text-cyan-200">
                {formatGainDb(Number.parseFloat(gain) || 0)}
              </span>
            </span>
            <input
              type="number"
              step="0.05"
              min="0"
              max="2"
              aria-label="Clip volume"
              data-testid="clip-prop-volume"
              value={gain}
              onChange={(e) => setGain(e.target.value)}
              className="mt-1 h-9 w-full rounded-xl border border-white/10 bg-ink-900/80 px-3 font-mono text-xs text-fg outline-none focus:border-violet-400"
            />
          </label>

          {/* Fade Curve Selectors */}
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="block text-xs font-medium text-fg-muted">
                Fade-In Curve
              </span>
              <select
                aria-label="Clip fade-in curve"
                data-testid="clip-prop-fade-in-curve"
                value={fadeInCurve}
                onChange={(e) => setFadeInCurve(e.target.value as FadeCurve)}
                className="mt-1 h-9 w-full rounded-xl border border-white/10 bg-ink-900/80 px-2 text-xs text-fg outline-none focus:border-violet-400"
              >
                {(['linear', 'equalPower', 'exponential'] as const).map((c) => (
                  <option key={c} value={c}>
                    {FADE_CURVE_LABELS[c]}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="block text-xs font-medium text-fg-muted">
                Fade-Out Curve
              </span>
              <select
                aria-label="Clip fade-out curve"
                data-testid="clip-prop-fade-out-curve"
                value={fadeOutCurve}
                onChange={(e) => setFadeOutCurve(e.target.value as FadeCurve)}
                className="mt-1 h-9 w-full rounded-xl border border-white/10 bg-ink-900/80 px-2 text-xs text-fg outline-none focus:border-violet-400"
              >
                {(['linear', 'equalPower', 'exponential'] as const).map((c) => (
                  <option key={c} value={c}>
                    {FADE_CURVE_LABELS[c]}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {/* M8.4–M8.5 Per-Clip Tempo & Pitch-Preserving Beat Matching Controls */}
        <div
          data-testid="clip-tempo-controls"
          className="mt-4 rounded-xl border border-violet-400/20 bg-violet-500/[0.06] p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Gauge className="size-4 text-cyan-300" aria-hidden />
              <span className="text-xs font-semibold text-fg">
                Tempo &amp; Beat Matching
              </span>
              <span
                data-testid="clip-prop-bpm-info"
                className="font-mono text-[11px] text-fg-muted"
              >
                Song BPM: {assetBpm ? formatBpm(assetBpm) : 'Unknown'}
                {typeof asset?.firstBeatOffsetSec === 'number'
                  ? ` · 1st beat ${asset.firstBeatOffsetSec.toFixed(2)}s`
                  : ''}
              </span>
              {assetBpm !== null && (
                <Badge
                  tone={
                    bpmCompat.status === 'exact'
                      ? 'cyan'
                      : bpmCompat.status === 'good'
                        ? 'violet'
                        : 'amber'
                  }
                  data-testid="clip-prop-bpm-compat-badge"
                >
                  {bpmCompat.label}
                </Badge>
              )}
            </div>

            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-fg">
              <input
                type="checkbox"
                data-testid="clip-prop-sync-bpm-toggle"
                disabled={assetBpm === null}
                checked={clipSynced}
                onChange={(e) =>
                  onUpdateClipTempo(
                    clip.id,
                    { syncToProjectBpm: e.target.checked },
                    e.target.checked
                      ? `Sync "${clip.name}" to ${projectBpm} BPM`
                      : `Unsync "${clip.name}" tempo`,
                  )
                }
                className="size-4 cursor-pointer accent-cyan-300 disabled:cursor-not-allowed"
              />
              <span>Sync to Project BPM ({projectBpm} BPM)</span>
            </label>
          </div>

          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <div>
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="clip-tempo-ratio-slider" className="font-medium text-fg-muted">
                  Tempo Ratio ({MIN_TEMPO_RATIO}× – {MAX_TEMPO_RATIO}×)
                </label>
                <span
                  data-testid="clip-prop-tempo-ratio-value"
                  className="font-mono text-xs font-semibold text-cyan-200"
                >
                  {clipRatio.toFixed(2)}×
                  {assetBpm ? ` (${(assetBpm * clipRatio).toFixed(1)} BPM)` : ''}
                </span>
              </div>
              <div className="mt-1.5 flex items-center gap-2">
                <input
                  id="clip-tempo-ratio-slider"
                  type="range"
                  aria-label="Clip tempo ratio"
                  data-testid="clip-prop-tempo-ratio-slider"
                  min={MIN_TEMPO_RATIO}
                  max={MAX_TEMPO_RATIO}
                  step={0.01}
                  value={clipRatio}
                  onChange={(e) =>
                    onUpdateClipTempo(
                      clip.id,
                      {
                        tempoRatio: Number(e.target.value),
                        syncToProjectBpm: false,
                      },
                      `Adjust tempo ratio of "${clip.name}"`,
                    )
                  }
                  className="h-1.5 flex-1 cursor-pointer accent-cyan-300"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  data-testid="clip-prop-tempo-reset"
                  disabled={Math.abs(clipRatio - 1) < 1e-4 && !clipSynced}
                  onClick={() =>
                    onUpdateClipTempo(
                      clip.id,
                      { tempoRatio: 1, syncToProjectBpm: false },
                      `Reset tempo of "${clip.name}" to 1.00×`,
                    )
                  }
                >
                  1.0×
                </Button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-fg-muted">
                Time-Stretch Mode
                <select
                  aria-label="Clip pitch preservation mode"
                  data-testid="clip-prop-pitch-mode"
                  value={clipPreservePitch ? 'wsola' : 'varispeed'}
                  onChange={(e) =>
                    onUpdateClipTempo(
                      clip.id,
                      { preservePitch: e.target.value === 'wsola' },
                      `Switch "${clip.name}" to ${e.target.value === 'wsola' ? 'Preserve Pitch (WSOLA)' : 'Varispeed'}`,
                    )
                  }
                  className="mt-1.5 h-8 w-full rounded-lg border border-white/10 bg-ink-900/90 px-2.5 text-xs text-fg outline-none focus:border-cyan-300"
                >
                  <option value="wsola">Preserve Pitch (WSOLA — Recommended)</option>
                  <option value="varispeed">Classic Varispeed (Pitch follows tempo)</option>
                </select>
              </label>
            </div>
          </div>

          {assetBpm !== null && !bpmCompat.withinSafeRange && (
            <div
              role="status"
              data-testid="clip-tempo-warning"
              className="mt-3 flex items-center gap-2 rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200"
            >
              <AlertTriangle className="size-3.5 shrink-0 text-amber-300" aria-hidden />
              <span>
                Large BPM difference ({bpmCompat.percentDiff}%): tempo matching is safely clamped to{' '}
                {MIN_TEMPO_RATIO}×–{MAX_TEMPO_RATIO}× to preserve audio quality.
              </span>
            </div>
          )}
        </div>

        {/* Dedicated Fade-In & Fade-Out Duration Controls (Sliders + Numeric Inputs) */}
        <div className="mt-4 grid gap-4 rounded-xl border border-white/5 bg-ink-900/50 p-3.5 sm:grid-cols-2">
          <div>
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="clip-fade-in-input" className="font-medium text-cyan-200">
                Fade-In Duration (s)
              </label>
              <span className="font-mono text-[11px] text-fg-subtle">
                Max {previewDuration.toFixed(2)}s
              </span>
            </div>
            <div className="mt-1.5 flex items-center gap-3">
              <input
                type="range"
                aria-label="Clip fade-in slider"
                data-testid="clip-prop-fade-in-slider"
                min={0}
                max={Math.max(0.1, previewDuration)}
                step={0.05}
                value={Math.min(Number.parseFloat(fadeIn) || 0, Math.max(0.1, previewDuration))}
                onChange={(e) => setFadeIn(e.target.value)}
                className="h-1.5 flex-1 cursor-pointer accent-cyan-300"
              />
              <input
                id="clip-fade-in-input"
                type="number"
                step="0.05"
                min="0"
                aria-label="Clip fade-in duration"
                data-testid="clip-prop-fade-in"
                value={fadeIn}
                onChange={(e) => setFadeIn(e.target.value)}
                className="h-8 w-20 rounded-lg border border-white/10 bg-ink-900/90 px-2.5 font-mono text-xs text-fg outline-none focus:border-cyan-300"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="clip-fade-out-input" className="font-medium text-violet-200">
                Fade-Out Duration (s)
              </label>
              <span className="font-mono text-[11px] text-fg-subtle">
                Max {previewDuration.toFixed(2)}s
              </span>
            </div>
            <div className="mt-1.5 flex items-center gap-3">
              <input
                type="range"
                aria-label="Clip fade-out slider"
                data-testid="clip-prop-fade-out-slider"
                min={0}
                max={Math.max(0.1, previewDuration)}
                step={0.05}
                value={Math.min(Number.parseFloat(fadeOut) || 0, Math.max(0.1, previewDuration))}
                onChange={(e) => setFadeOut(e.target.value)}
                className="h-1.5 flex-1 cursor-pointer accent-violet-400"
              />
              <input
                id="clip-fade-out-input"
                type="number"
                step="0.05"
                min="0"
                aria-label="Clip fade-out duration"
                data-testid="clip-prop-fade-out"
                value={fadeOut}
                onChange={(e) => setFadeOut(e.target.value)}
                className="h-8 w-20 rounded-lg border border-white/10 bg-ink-900/90 px-2.5 font-mono text-xs text-fg outline-none focus:border-violet-400"
              />
            </div>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            data-testid="clip-prop-error"
            className="mt-4 flex items-center gap-2 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
          >
            <AlertCircle className="size-4 shrink-0 text-rose-300" aria-hidden />
            <span>{error}</span>
          </div>
        )}

        <div className="mt-4 flex items-center justify-between gap-3 border-t border-white/5 pt-4">
          <p className="text-xs text-fg-subtle">
            Non-destructive editing: trimming and fades never alter your original uploaded audio file.
          </p>
          <div className="flex items-center gap-2">
            {savedFeedback && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-300">
                <Check className="size-3.5" /> Applied
              </span>
            )}
            <Button
              type="submit"
              size="sm"
              variant="primary"
              data-testid="clip-prop-apply"
            >
              Apply Properties
            </Button>
          </div>
        </div>
      </form>
    </section>
  );
}
