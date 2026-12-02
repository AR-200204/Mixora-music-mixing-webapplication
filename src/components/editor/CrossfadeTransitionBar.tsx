import { useState } from 'react';
import { Blend } from 'lucide-react';
import type { FadeCurve, ProjectRecord } from '@/types/project';
import {
  findTrackTransitionPairs,
  type ApplyCrossfadeOptions,
  type ClipTransitionPair,
} from '@/lib/timelineEditing';
import { getBeatCrossfadePresets, getProjectBeatGrid } from '@/lib/beatGrid';
import { Button } from '@/components/common/Button';
import { Badge } from '@/components/common/Badge';

interface CrossfadeTransitionBarProps {
  project: ProjectRecord;
  selectedClipId: string | null;
  onApplyCrossfade: (
    leadingClipId: string,
    trailingClipId: string,
    options?: ApplyCrossfadeOptions,
  ) => void;
}

/**
 * Crossfade Transitions Control Bar (Milestone M5).
 *
 * Detects adjacent or overlapping clips on any track, prioritizes pairs involving
 * the currently selected clip, and allows creating or adjusting a smooth
 * equal-power (or linear/exponential) crossfade where the leading clip fades out
 * while the trailing clip fades in over the overlap window.
 */
export function CrossfadeTransitionBar({
  project,
  selectedClipId,
  onApplyCrossfade,
}: CrossfadeTransitionBarProps) {
  const pairs = findTrackTransitionPairs(project);
  const beatGrid = getProjectBeatGrid(project);
  const beatPresets = getBeatCrossfadePresets(beatGrid.bpm);
  const [selectedPairId, setSelectedPairId] = useState<string>('');
  const [durationInput, setDurationInput] = useState<string>('1.0');
  const [curveInput, setCurveInput] = useState<FadeCurve>('equalPower');

  if (pairs.length === 0) {
    return (
      <div
        data-testid="crossfade-bar-empty"
        className="flex flex-wrap items-center justify-between gap-3 border-b border-white/5 bg-ink-900/50 px-5 py-2.5 text-xs text-fg-subtle"
      >
        <span className="inline-flex items-center gap-2">
          <Blend className="size-3.5 text-violet-300" aria-hidden />
          <span>
            <strong className="font-medium text-fg-muted">Crossfades:</strong> Place two or more clips on the same track to create a smooth equal-power crossfade transition between them.
          </span>
        </span>
      </div>
    );
  }

  // Prefer a pair involving the currently selected clip, or the user-chosen pair, or the first pair
  const activePair: ClipTransitionPair =
    (selectedClipId
      ? pairs.find(
          (p) =>
            p.leadingClip.id === selectedClipId ||
            p.trailingClip.id === selectedClipId,
        )
      : undefined) ??
    pairs.find((p) => p.id === selectedPairId) ??
    pairs[0]!;

  const parsedDuration = Math.max(
    0,
    Math.min(
      activePair.maxCrossfadeSec,
      Number.parseFloat(durationInput) || 0,
    ),
  );

  return (
    <div
      data-testid="crossfade-transition-bar"
      className="flex flex-wrap items-center justify-between gap-3 border-b border-white/5 bg-ink-900/60 px-5 py-3"
    >
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-violet-200">
          <Blend className="size-4 text-violet-300" aria-hidden />
          Crossfade Transition
        </span>

        <select
          aria-label="Select clip pair to crossfade"
          data-testid="crossfade-pair-select"
          value={activePair.id}
          onChange={(e) => {
            const nextId = e.target.value;
            setSelectedPairId(nextId);
            const found = pairs.find((p) => p.id === nextId);
            if (found && found.overlapDurationSec > 0) {
              setDurationInput(found.overlapDurationSec.toFixed(2));
            }
          }}
          className="h-8 rounded-lg border border-white/10 bg-ink-850 px-2.5 text-xs text-fg outline-none focus:border-violet-400"
        >
          {pairs.map((pair) => {
            const track = project.tracks.find((t) => t.id === pair.trackId);
            return (
              <option key={pair.id} value={pair.id}>
                [{track?.name ?? 'Track'}] {pair.leadingClip.name} ↔ {pair.trailingClip.name}
                {pair.overlapDurationSec > 0
                  ? ` (overlap ${pair.overlapDurationSec.toFixed(2)}s)`
                  : ' (adjacent)'}
              </option>
            );
          })}
        </select>

        {activePair.isCrossfaded ? (
          <Badge tone="cyan" data-testid="crossfade-active-badge">
            Active ({activePair.overlapDurationSec.toFixed(2)}s · {activePair.curve})
          </Badge>
        ) : activePair.overlapDurationSec > 0 ? (
          <Badge tone="violet" data-testid="crossfade-overlap-badge">
            Overlapping ({activePair.overlapDurationSec.toFixed(2)}s)
          </Badge>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <div className="flex items-center gap-1" role="group" aria-label="Beat crossfade presets">
          {beatPresets.map((preset) => (
            <button
              key={preset.beats}
              type="button"
              data-testid={`studio-crossfade-beat-preset-${preset.beats}`}
              disabled={preset.durationSec > activePair.maxCrossfadeSec + 0.01}
              title={`Apply ${preset.label} (${preset.durationSec.toFixed(2)}s at ${beatGrid.bpm} BPM) equal-power crossfade`}
              onClick={() => {
                setDurationInput(preset.durationSec.toFixed(2));
                onApplyCrossfade(
                  activePair.leadingClip.id,
                  activePair.trailingClip.id,
                  {
                    durationSec: preset.durationSec,
                    curve: curveInput,
                    alignOverlap: true,
                  },
                );
              }}
              className="h-8 rounded-lg border border-white/10 bg-ink-850 px-2 text-[11px] font-medium text-cyan-200 transition hover:border-cyan-300/60 hover:bg-cyan-400/15 disabled:opacity-35"
            >
              {preset.label}
            </button>
          ))}
        </div>

        <label className="flex items-center gap-1.5 text-xs text-fg-muted">
          <span>Duration (s)</span>
          <input
            type="number"
            aria-label="Crossfade duration in seconds"
            data-testid="crossfade-duration-input"
            min={0.1}
            max={Math.max(0.1, activePair.maxCrossfadeSec)}
            step={0.1}
            value={durationInput}
            onChange={(e) => setDurationInput(e.target.value)}
            className="h-8 w-20 rounded-lg border border-white/10 bg-ink-850 px-2.5 font-mono text-xs text-fg outline-none focus:border-violet-400"
          />
        </label>

        <label className="flex items-center gap-1.5 text-xs text-fg-muted">
          <span>Curve</span>
          <select
            aria-label="Crossfade curve"
            data-testid="crossfade-curve-select"
            value={curveInput}
            onChange={(e) => setCurveInput(e.target.value as FadeCurve)}
            className="h-8 rounded-lg border border-white/10 bg-ink-850 px-2 text-xs text-fg outline-none focus:border-violet-400"
          >
            <option value="equalPower">Equal-Power (Default)</option>
            <option value="linear">Linear</option>
            <option value="exponential">Exponential</option>
          </select>
        </label>

        <Button
          size="sm"
          variant="primary"
          data-testid="apply-crossfade-button"
          disabled={activePair.maxCrossfadeSec < 0.1}
          leftIcon={<Blend className="size-3.5" />}
          onClick={() =>
            onApplyCrossfade(
              activePair.leadingClip.id,
              activePair.trailingClip.id,
              {
                durationSec: parsedDuration > 0 ? parsedDuration : 1.0,
                curve: curveInput,
                alignOverlap: true,
              },
            )
          }
        >
          Apply Crossfade
        </Button>
      </div>
    </div>
  );
}
