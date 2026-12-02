import { useState, type FormEvent } from 'react';
import { Activity, Check, RotateCcw, X } from 'lucide-react';
import type { AudioAssetRecord } from '@/types/project';
import {
  clampBpm,
  formatBpm,
  getEffectiveAssetBpm,
  MAX_BPM,
  MIN_BPM,
  validateManualBpm,
} from '@/audio/bpmDetector';
import { Button } from '@/components/common/Button';
import { cn } from '@/lib/cn';

interface AssetBpmBadgeEditorProps {
  asset: AudioAssetRecord;
  onUpdateBpm: (asset: AudioAssetRecord, manualBpm: number | null) => Promise<void> | void;
}

/**
 * Displays an audio file's detected or manually corrected BPM badge and provides
 * an inline manual BPM editor (custom BPM input, ½× / 2× octave fixers, and Reset).
 */
export function AssetBpmBadgeEditor({ asset, onUpdateBpm }: AssetBpmBadgeEditorProps) {
  const effectiveBpm = getEffectiveAssetBpm(asset);
  const isManual = typeof asset.manualBpm === 'number' && Number.isFinite(asset.manualBpm);

  const [isEditing, setIsEditing] = useState(false);
  const [bpmInput, setBpmInput] = useState<string>(
    effectiveBpm !== null ? String(effectiveBpm) : '120',
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const openEditor = () => {
    setBpmInput(effectiveBpm !== null ? String(effectiveBpm) : '120');
    setError(null);
    setIsEditing(true);
  };

  const applyBpmValue = async (targetBpm: number | null) => {
    setError(null);
    if (targetBpm !== null) {
      const validationErr = validateManualBpm(targetBpm);
      if (validationErr) {
        setError(validationErr);
        return;
      }
    }
    setSaving(true);
    try {
      await onUpdateBpm(asset, targetBpm !== null ? clampBpm(targetBpm) : null);
      setIsEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save BPM.');
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = Number.parseFloat(bpmInput);
    void applyBpmValue(parsed);
  };

  const handleScale = (factor: 0.5 | 2) => {
    const current = Number.parseFloat(bpmInput) || effectiveBpm || 120;
    const scaled = clampBpm(current * factor);
    setBpmInput(String(scaled));
    setError(null);
  };

  const confidencePct =
    typeof asset.bpmConfidence === 'number' ? Math.round(asset.bpmConfidence * 100) : null;
  const firstBeatSec =
    typeof asset.firstBeatOffsetSec === 'number' ? asset.firstBeatOffsetSec : 0;

  return (
    <div
      className="mt-2"
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          data-testid="asset-bpm-badge"
          data-effective-bpm={effectiveBpm ?? ''}
          data-is-manual={isManual ? 'true' : 'false'}
          onClick={() => (isEditing ? setIsEditing(false) : openEditor())}
          title="Click to manually edit or verify this song's BPM"
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold ring-1 transition ring-inset',
            effectiveBpm === null
              ? 'bg-amber-400/10 text-amber-200 ring-amber-300/30 hover:bg-amber-400/20'
              : isManual
                ? 'bg-cyan-400/15 text-cyan-200 ring-cyan-300/40 hover:bg-cyan-400/25'
                : 'bg-violet-500/15 text-violet-200 ring-violet-400/35 hover:bg-violet-500/25',
          )}
        >
          <Activity className="size-3" aria-hidden />
          <span>{effectiveBpm !== null ? formatBpm(effectiveBpm) : 'BPM uncertain · Edit'}</span>
          {isManual && <span className="text-[10px] font-normal text-cyan-200/80">(Manual)</span>}
        </button>

        {effectiveBpm !== null && !isEditing && (
          <span
            data-testid="asset-bpm-meta"
            className="text-[10px] text-fg-subtle"
          >
            {isManual
              ? asset.detectedBpm
                ? `Auto: ${formatBpm(asset.detectedBpm)}`
                : 'Manual override'
              : confidencePct !== null
                ? `${confidencePct}% conf · 1st beat ${firstBeatSec.toFixed(2)}s`
                : `1st beat ${firstBeatSec.toFixed(2)}s`}
          </span>
        )}
      </div>

      {isEditing && (
        <form
          onSubmit={handleSubmit}
          data-testid="asset-bpm-editor"
          noValidate
          className="mt-2 rounded-xl border border-violet-400/30 bg-ink-950/90 p-3"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-fg">
              Correct Song BPM ({MIN_BPM}–{MAX_BPM})
            </span>
            <button
              type="button"
              aria-label="Close BPM editor"
              onClick={() => setIsEditing(false)}
              className="rounded p-0.5 text-fg-subtle hover:bg-white/5 hover:text-fg"
            >
              <X className="size-3.5" />
            </button>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <input
              type="number"
              aria-label={`Manual BPM for ${asset.fileName}`}
              data-testid="asset-bpm-input"
              min={MIN_BPM}
              max={MAX_BPM}
              step="0.1"
              value={bpmInput}
              disabled={saving}
              onChange={(e) => {
                setBpmInput(e.target.value);
                if (error) setError(null);
              }}
              className="h-8 w-24 rounded-lg border border-white/15 bg-ink-900 px-2.5 font-mono text-xs text-fg outline-none focus:border-cyan-300"
            />
            <button
              type="button"
              data-testid="asset-bpm-half"
              title="Halve BPM (fix double-time detection)"
              disabled={saving}
              onClick={() => handleScale(0.5)}
              className="h-8 rounded-lg bg-white/[0.06] px-2 font-mono text-xs font-medium text-fg-muted ring-1 ring-white/10 transition hover:bg-white/[0.12] hover:text-fg"
            >
              ½×
            </button>
            <button
              type="button"
              data-testid="asset-bpm-double"
              title="Double BPM (fix half-time detection)"
              disabled={saving}
              onClick={() => handleScale(2)}
              className="h-8 rounded-lg bg-white/[0.06] px-2 font-mono text-xs font-medium text-fg-muted ring-1 ring-white/10 transition hover:bg-white/[0.12] hover:text-fg"
            >
              2×
            </button>
            <Button
              type="submit"
              size="sm"
              variant="primary"
              data-testid="asset-bpm-save"
              disabled={saving}
              className="!h-8 !px-3 !text-xs"
              leftIcon={<Check className="size-3.5" />}
            >
              Save
            </Button>
            {isManual && (
              <button
                type="button"
                data-testid="asset-bpm-reset"
                title="Reset back to automatically detected BPM"
                disabled={saving}
                onClick={() => void applyBpmValue(null)}
                className="inline-flex h-8 items-center gap-1 rounded-lg bg-white/[0.05] px-2 text-[11px] font-medium text-fg-muted transition hover:bg-white/[0.1] hover:text-fg"
              >
                <RotateCcw className="size-3" /> Reset
              </button>
            )}
          </div>

          {error && (
            <p
              role="alert"
              data-testid="asset-bpm-error"
              className="mt-1.5 text-[11px] text-rose-300"
            >
              {error}
            </p>
          )}

          <p className="mt-2 text-[10px] text-fg-subtle">
            {asset.detectedBpm !== null && asset.detectedBpm !== undefined
              ? `Auto-detected: ${formatBpm(asset.detectedBpm)} (${confidencePct ?? 0}% confidence · 1st beat at ${firstBeatSec.toFixed(2)}s)`
              : 'Auto-detection was uncertain (e.g. ambient, silence, or variable tempo). Enter BPM manually.'}
          </p>
        </form>
      )}
    </div>
  );
}
