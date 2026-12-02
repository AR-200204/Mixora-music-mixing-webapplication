import { Fragment, useEffect, useMemo, useState, type DragEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Blend,
  Gauge,
  Layers,
  Loader2,
  Music,
  Pause,
  Play,
  Redo2,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  Volume2,
} from 'lucide-react';
import type {
  AudioAssetRecord,
  ProjectBeatGridSettings,
  ProjectClip,
  ProjectRecord,
} from '@/types/project';
import type { EngineSnapshot } from '@/audio-engine/types';
import {
  canSplitClipAtPlayhead,
  getClipSourceBounds,
  MIN_CLIP_DURATION_SEC,
  MIXORA_ASSET_DRAG_MIME,
  roundTimeSec,
  type ClipTempoPatch,
} from '@/lib/timelineEditing';
import { formatBpm, getEffectiveAssetBpm } from '@/audio/bpmDetector';
import {
  assessBpmCompatibility,
  getBeatCrossfadePresets,
  getClipTempoRatio,
  getProjectBeatGrid,
  isClipTempoStretched,
} from '@/lib/beatGrid';
import { getSimpleModeSummary } from '@/lib/simpleMode';
import { buildFadeCurveSvgPaths } from '@/lib/fadeCurveSvg';
import { ClipWaveform } from './ClipWaveform';
import { ExportPanel } from './ExportPanel';
import { Button } from '@/components/common/Button';
import { Badge } from '@/components/common/Badge';
import { IconButton } from '@/components/common/IconButton';
import { formatDuration, formatTimecode, pluralize } from '@/lib/format';
import { cn } from '@/lib/cn';

const SIMPLE_CLIP_DRAG_MIME = 'application/x-mixora-simple-clip-id';

interface SimpleModeWorkspaceProps {
  project: ProjectRecord;
  assets: AudioAssetRecord[];
  selectedClipId: string | null;
  onSelectClip: (clipId: string | null) => void;
  snapshot: EngineSnapshot;
  position: number;
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
  onUndo: () => void;
  onRedo: () => void;
  onTogglePlay: () => void;
  onStop: () => void;
  onRestart: () => void;
  onSeek: (positionSec: number) => void;
  onMasterVolumeChange: (volume: number) => void;
  onAppendSong: (asset: AudioAssetRecord) => void;
  onReorderClip: (clipId: string, targetIndex: number) => void;
  onUpdateSimpleClip: (
    clipId: string,
    patch: {
      gain?: number;
      fadeInSec?: number;
      fadeOutSec?: number;
      sourceStart?: number;
      sourceEnd?: number;
    },
    historyLabel?: string,
  ) => void;
  onSetSimpleCrossfade: (
    leadingClipId: string,
    trailingClipId: string,
    durationSec: number,
  ) => void;
  onUpdateBeatGrid: (patch: Partial<ProjectBeatGridSettings>, historyLabel?: string) => void;
  onUpdateClipTempo: (clipId: string, patch: ClipTempoPatch, historyLabel?: string) => void;
  onSplitSelectedClip: () => void;
  onRemoveClip: (clipId: string) => void;
  onSwitchToStudioMode: () => void;
  onReimportExportedFile: (file: File) => void;
}

/**
 * Simple Mode Workspace (Milestone M7).
 *
 * A welcoming, beginner-friendly view over the exact same `ProjectRecord` and
 * `AudioEngine` used by Studio Mode:
 * - Visual song sequence strip with drag-and-drop reordering & Move Left/Right buttons
 * - Inline Crossfade bridges between adjacent songs (`Off`, `1s`, `2s`, `3s`, or custom)
 * - Friendly Selected Song controls: Volume, Trim Start/End, Fade-In/Out, Split, Remove
 * - Complete Mix Preview player with playhead progress bar
 * - Preserves (and informs the user about) any Studio Mode extra tracks or effects
 * - Simplified WAV/MP3 Export panel
 */
export function SimpleModeWorkspace({
  project,
  assets,
  selectedClipId,
  onSelectClip,
  snapshot,
  position,
  canUndo,
  canRedo,
  undoLabel,
  redoLabel,
  onUndo,
  onRedo,
  onTogglePlay,
  onStop,
  onRestart,
  onSeek,
  onMasterVolumeChange,
  onAppendSong,
  onReorderClip,
  onUpdateSimpleClip,
  onSetSimpleCrossfade,
  onUpdateBeatGrid,
  onUpdateClipTempo,
  onSplitSelectedClip,
  onRemoveClip,
  onSwitchToStudioMode,
  onReimportExportedFile,
}: SimpleModeWorkspaceProps) {
  const [activeCrossfadePairKey, setActiveCrossfadePairKey] = useState<string | null>(
    null,
  );
  const [isStripDragOver, setIsStripDragOver] = useState(false);
  const [draggedClipId, setDraggedClipId] = useState<string | null>(null);

  const beatGrid = useMemo(() => getProjectBeatGrid(project), [project]);
  const beatCrossfadePresets = useMemo(
    () => getBeatCrossfadePresets(beatGrid.bpm),
    [beatGrid.bpm],
  );
  const [bpmDraft, setBpmDraft] = useState<string>(String(beatGrid.bpm));

  useEffect(() => {
    setBpmDraft(String(beatGrid.bpm));
  }, [beatGrid.bpm]);

  const handleCommitSimpleBpm = () => {
    const parsed = Number.parseFloat(bpmDraft);
    if (!Number.isFinite(parsed) || parsed < 40 || parsed > 240) {
      setBpmDraft(String(beatGrid.bpm));
      return;
    }
    const rounded = Math.round(parsed * 10) / 10;
    setBpmDraft(String(rounded));
    if (Math.abs(rounded - beatGrid.bpm) > 1e-4) {
      onUpdateBeatGrid({ bpm: rounded }, `Set Mix Tempo to ${rounded} BPM`);
    }
  };

  const summary = useMemo(() => getSimpleModeSummary(project), [project]);
  const { sequenceClips, extraTrackCount, extraTrackClipCount, activeEffectsCount } =
    summary;

  const assetsById = useMemo(() => {
    const map = new Map<string, AudioAssetRecord>();
    for (const a of assets) map.set(a.id, a);
    return map;
  }, [assets]);

  const selectedClip: ProjectClip | null =
    (selectedClipId ? project.clips[selectedClipId] : null) ??
    sequenceClips[0] ??
    null;

  const selectedAsset = selectedClip
    ? assetsById.get(selectedClip.assetId)
    : undefined;

  const duration = snapshot.duration;
  const isPlaying = snapshot.state === 'playing';
  const isLoading = snapshot.state === 'loading';
  const canSplit = canSplitClipAtPlayhead(selectedClip, position);

  const hasStudioLayers =
    extraTrackCount > 0 || extraTrackClipCount > 0 || activeEffectsCount > 0;

  // Handle dropping a song from the Audio Library into the Simple Mix Strip
  const handleStripDragOver = (e: DragEvent<HTMLDivElement>) => {
    const types = Array.from(e.dataTransfer?.types ?? []);
    if (types.includes(MIXORA_ASSET_DRAG_MIME) || types.includes('text/plain')) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      if (!isStripDragOver) setIsStripDragOver(true);
    }
  };

  const handleStripDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsStripDragOver(false);
    const assetId = e.dataTransfer.getData(MIXORA_ASSET_DRAG_MIME);
    if (assetId) {
      const asset = assetsById.get(assetId);
      if (asset) onAppendSong(asset);
    }
  };

  const handleCardDragStart = (e: DragEvent<HTMLDivElement>, clipId: string) => {
    setDraggedClipId(clipId);
    e.dataTransfer.setData(SIMPLE_CLIP_DRAG_MIME, clipId);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleCardDrop = (e: DragEvent<HTMLDivElement>, targetIndex: number) => {
    e.preventDefault();
    e.stopPropagation();
    setIsStripDragOver(false);

    const movedClipId = e.dataTransfer.getData(SIMPLE_CLIP_DRAG_MIME) || draggedClipId;
    setDraggedClipId(null);
    if (movedClipId) {
      onReorderClip(movedClipId, targetIndex);
      return;
    }

    const assetId = e.dataTransfer.getData(MIXORA_ASSET_DRAG_MIME);
    if (assetId) {
      const asset = assetsById.get(assetId);
      if (asset) onAppendSong(asset);
    }
  };

  return (
    <div data-testid="simple-mode-workspace" className="flex flex-col gap-6">
      {/* Studio Layers Preserved Notice (shown when extra tracks or effects exist) */}
      {hasStudioLayers && (
        <div
          data-testid="simple-mode-studio-layers-banner"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-violet-400/25 bg-violet-500/10 px-4 py-3 text-xs text-violet-100"
        >
          <div className="flex items-center gap-2.5">
            <Layers className="size-4 shrink-0 text-cyan-300" aria-hidden />
            <span>
              <strong className="font-semibold">Studio layers active &amp; preserved:</strong>{' '}
              {extraTrackCount > 0 &&
                `${pluralize(extraTrackCount, 'extra track')} (${pluralize(extraTrackClipCount, 'clip')})`}
              {extraTrackCount > 0 && activeEffectsCount > 0 ? ' · ' : ''}
              {activeEffectsCount > 0 && `${pluralize(activeEffectsCount, 'active audio effect')}`}
              . Everything plays and exports automatically.
            </span>
          </div>
          <Button
            size="sm"
            variant="secondary"
            data-testid="simple-banner-switch-studio"
            leftIcon={<SlidersHorizontal className="size-3.5" />}
            onClick={onSwitchToStudioMode}
          >
            Open in Studio Mode
          </Button>
        </div>
      )}

      {/* 1. Complete Mix Preview Bar */}
      <section
        aria-label="Simple Mix Player"
        data-testid="simple-mix-player"
        className="panel overflow-hidden"
      >
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/5 bg-ink-850/85 px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-xl bg-brand-gradient text-white shadow-glow">
              <Sparkles className="size-5" aria-hidden />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-display text-base font-semibold text-fg">
                  Your Mix Preview
                </h2>
                <span data-testid="engine-transport-state">
                  <Badge
                    tone={
                      isPlaying
                        ? 'cyan'
                        : snapshot.state === 'ended'
                          ? 'violet'
                          : 'neutral'
                    }
                  >
                    {snapshot.state}
                  </Badge>
                </span>
                {snapshot.isTempoProcessing && (
                  <span
                    data-testid="tempo-processing-indicator"
                    className="inline-flex items-center gap-1.5 rounded-full bg-cyan-400/15 px-2.5 py-0.5 text-[11px] font-medium text-cyan-200 ring-1 ring-cyan-300/35"
                  >
                    <Loader2 className="size-3 animate-spin" aria-hidden />
                    Matching tempo…
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-fg-subtle">
                {pluralize(sequenceClips.length, 'song')} in sequence · Total mix{' '}
                {formatDuration(duration)} · Mix Tempo {beatGrid.bpm} BPM
              </p>
            </div>
          </div>

          {/* Primary Play / Stop / Undo / Mix Tempo / Volume */}
          <div className="flex flex-wrap items-center gap-3">
            {/* Beginner-Friendly Mix Tempo Control */}
            <div className="flex items-center gap-2 rounded-xl bg-ink-900/75 px-3 py-1.5 ring-1 ring-violet-400/25">
              <Gauge className="size-4 text-cyan-300" aria-hidden />
              <label className="flex items-center gap-1.5 text-xs text-fg-muted">
                <span className="font-medium text-fg">Mix Tempo</span>
                <input
                  type="number"
                  aria-label="Mix Tempo BPM"
                  data-testid="simple-project-bpm-input"
                  min={40}
                  max={240}
                  step={0.5}
                  value={bpmDraft}
                  onChange={(e) => setBpmDraft(e.target.value)}
                  onBlur={handleCommitSimpleBpm}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleCommitSimpleBpm();
                  }}
                  className="h-7 w-18 rounded-lg border border-white/10 bg-ink-950/90 px-2 font-mono text-xs font-semibold text-cyan-200 outline-none focus:border-cyan-300"
                />
                <span className="text-[11px] text-fg-subtle">BPM</span>
              </label>
            </div>
            <div className="flex items-center gap-2">
              <Button
                size="md"
                variant="primary"
                data-testid="engine-play-pause"
                disabled={Object.keys(project.clips).length === 0 || isLoading}
                onClick={onTogglePlay}
                leftIcon={
                  isLoading ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : isPlaying ? (
                    <Pause className="size-4 fill-current" />
                  ) : (
                    <Play className="size-4 fill-current" />
                  )
                }
              >
                {isLoading ? 'Loading…' : isPlaying ? 'Pause Mix' : 'Play Mix'}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                data-testid="engine-stop"
                disabled={
                  Object.keys(project.clips).length === 0 ||
                  (snapshot.state === 'stopped' && position === 0)
                }
                onClick={onStop}
                leftIcon={<Square className="size-3.5 fill-current" />}
              >
                Stop
              </Button>
              <IconButton
                size="sm"
                label="Restart mix from beginning"
                data-testid="engine-restart"
                icon={<RotateCcw className="size-4" />}
                disabled={Object.keys(project.clips).length === 0}
                onClick={onRestart}
              />
            </div>

            <div className="flex items-center gap-1.5">
              <IconButton
                size="sm"
                label={undoLabel ? `Undo: ${undoLabel}` : 'Undo'}
                data-testid="timeline-undo-button"
                disabled={!canUndo}
                icon={<Undo2 className="size-4" />}
                onClick={onUndo}
              />
              <IconButton
                size="sm"
                label={redoLabel ? `Redo: ${redoLabel}` : 'Redo'}
                data-testid="timeline-redo-button"
                disabled={!canRedo}
                icon={<Redo2 className="size-4" />}
                onClick={onRedo}
              />
            </div>

            {/* Mix Master Volume */}
            <div className="flex items-center gap-2 rounded-xl bg-ink-900/75 px-3 py-1.5 ring-1 ring-white/5">
              <Volume2 className="size-4 text-violet-300" aria-hidden />
              <label className="flex items-center gap-2 text-xs text-fg-muted">
                <span>Mix Vol</span>
                <input
                  type="range"
                  aria-label="Master volume"
                  data-testid="engine-master-volume"
                  min={0}
                  max={1.5}
                  step={0.01}
                  value={project.master.volume}
                  onChange={(e) => onMasterVolumeChange(Number(e.target.value))}
                  className="h-1.5 w-20 cursor-pointer accent-violet-400"
                />
              </label>
              <span className="w-10 text-right font-mono text-[11px] text-cyan-200">
                {Math.round(project.master.volume * 100)}%
              </span>
            </div>
          </div>
        </div>

        {/* Interactive Mix Progress Bar */}
        <div className="flex items-center gap-3 bg-ink-900/65 px-5 py-3.5">
          <span
            data-testid="engine-current-time"
            className="w-14 font-mono text-xs font-semibold text-cyan-200"
          >
            {formatTimecode(position)}
          </span>
          <input
            type="range"
            aria-label="Seek mix playback position"
            data-testid="engine-seek-slider"
            min={0}
            max={Math.max(0.01, duration)}
            step={0.05}
            disabled={duration <= 0}
            value={Math.min(position, Math.max(0.01, duration))}
            onChange={(e) => onSeek(Number(e.target.value))}
            className="h-2 flex-1 cursor-pointer accent-cyan-300"
          />
          <span
            data-testid="engine-total-duration"
            className="w-14 text-right font-mono text-xs text-fg-muted"
          >
            {formatTimecode(duration)}
          </span>
        </div>
      </section>

      {/* 2. Simple Song Sequence Strip */}
      <section
        aria-label="Song Sequence"
        data-testid="simple-song-strip"
        onDragOver={handleStripDragOver}
        onDragLeave={() => setIsStripDragOver(false)}
        onDrop={handleStripDrop}
        className={cn(
          'panel overflow-hidden transition',
          isStripDragOver && 'border-cyan-300/70 ring-2 ring-cyan-300/35',
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/5 bg-ink-850/75 px-5 py-3.5">
          <div>
            <h3 className="font-display text-sm font-semibold text-fg">
              1. Arrange Your Songs &amp; Transitions
            </h3>
            <p className="mt-0.5 text-xs text-fg-subtle">
              Drag songs from the library on the left or click <strong className="text-fg-muted">+</strong> to add them. Reorder cards or click the blend button between songs to crossfade.
            </p>
          </div>
          {assets.length > 0 && (
            <Button
              size="sm"
              variant="secondary"
              data-testid="simple-add-next-song"
              onClick={() => onAppendSong(assets[0]!)}
            >
              + Add "{assets[0]!.fileName}"
            </Button>
          )}
        </div>

        <div className="p-5">
          {sequenceClips.length === 0 ? (
            <div
              data-testid="simple-strip-empty"
              className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/15 bg-ink-900/50 px-6 py-12 text-center"
            >
              <div className="flex size-12 items-center justify-center rounded-2xl bg-violet-500/15 text-violet-300 ring-1 ring-white/10">
                <Music className="size-6" aria-hidden />
              </div>
              <h4 className="mt-4 font-display text-base font-semibold text-fg">
                Drop your first song here to start mixing
              </h4>
              <p className="mt-1.5 max-w-md text-xs leading-relaxed text-fg-muted">
                Upload MP3 or WAV songs in the Audio Library on the left, then drag them into this strip or click the <strong className="text-fg">+</strong> button next to any song.
              </p>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              {sequenceClips.map((clip, idx) => {
                const asset = assetsById.get(clip.assetId);
                const isSelected = selectedClip?.id === clip.id;
                const bounds = getClipSourceBounds(clip);
                const isPlayheadInside =
                  position >= clip.start && position <= clip.start + clip.duration;

                const fadeInPct =
                  clip.duration > 0
                    ? Math.min(100, (clip.fadeIn.duration / clip.duration) * 100)
                    : 0;
                const fadeOutPct =
                  clip.duration > 0
                    ? Math.min(100, (clip.fadeOut.duration / clip.duration) * 100)
                    : 0;
                const fadePaths = buildFadeCurveSvgPaths({
                  fadeInPct,
                  fadeInCurve: clip.fadeIn.curve,
                  fadeOutPct,
                  fadeOutCurve: clip.fadeOut.curve,
                });

                const nextClip = sequenceClips[idx + 1];
                const pairKey = nextClip ? `${clip.id}__${nextClip.id}` : null;
                const overlapSec = nextClip
                  ? roundTimeSec(Math.max(0, clip.start + clip.duration - nextClip.start))
                  : 0;
                const isCrossfadeActive =
                  overlapSec > 0.05 &&
                  clip.fadeOut.duration > 0.05 &&
                  (nextClip?.fadeIn.duration ?? 0) > 0.05;
                const maxCrossfade = nextClip
                  ? roundTimeSec(
                      Math.max(
                        0.1,
                        Math.min(
                          clip.duration - clip.fadeIn.duration,
                          nextClip.duration - nextClip.fadeOut.duration,
                        ),
                      ),
                    )
                  : 0;

                return (
                  <Fragment key={clip.id}>
                    {/* Song Card */}
                    <div
                      draggable
                      onDragStart={(e) => handleCardDragStart(e, clip.id)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => handleCardDrop(e, idx)}
                      onClick={() => onSelectClip(clip.id)}
                      data-testid="simple-clip-card"
                      data-clip-id={clip.id}
                      data-clip-name={clip.name}
                      data-clip-index={idx}
                      data-clip-selected={isSelected ? 'true' : 'false'}
                      className={cn(
                        'relative flex w-64 cursor-pointer flex-col overflow-hidden rounded-2xl border p-3.5 transition',
                        isSelected
                          ? 'border-cyan-300/80 bg-violet-500/15 ring-2 ring-cyan-300/60 shadow-[0_0_26px_-8px_rgb(34_211_238_/_0.6)]'
                          : 'border-white/10 bg-ink-850/85 hover:border-violet-400/40 hover:bg-ink-800/90',
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-brand-gradient font-mono text-[11px] font-bold text-white">
                            {idx + 1}
                          </span>
                          <p
                            className="truncate text-sm font-semibold text-fg"
                            title={clip.name}
                          >
                            {clip.name}
                          </p>
                        </div>

                        {/* Reorder Left / Right & Remove */}
                        <div
                          className="flex shrink-0 items-center gap-0.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <IconButton
                            size="sm"
                            label={`Move ${clip.name} earlier`}
                            data-testid={`simple-move-left-${idx}`}
                            disabled={idx === 0}
                            icon={<ArrowLeft className="size-3.5" />}
                            onClick={() => onReorderClip(clip.id, idx - 1)}
                          />
                          <IconButton
                            size="sm"
                            label={`Move ${clip.name} later`}
                            data-testid={`simple-move-right-${idx}`}
                            disabled={idx === sequenceClips.length - 1}
                            icon={<ArrowRight className="size-3.5" />}
                            onClick={() => onReorderClip(clip.id, idx + 1)}
                          />
                        </div>
                      </div>

                      {/* Real Waveform Preview with Fade Curves */}
                      <div className="relative mt-3 h-14 overflow-hidden rounded-xl bg-ink-950/80 px-2 py-1.5 ring-1 ring-white/5">
                        <ClipWaveform
                          peaks={asset?.peaks ?? [0.3, 0.7, 0.5, 0.85, 0.4]}
                          assetDurationSec={asset?.durationSec ?? bounds.sourceEnd}
                          sourceStartSec={clip.offset}
                          clipDurationSec={Math.max(0.01, bounds.sourceEnd - bounds.sourceStart)}
                          color="#a78bfa"
                        />

                        {(fadePaths.fadeInLinePath || fadePaths.fadeOutLinePath) && (
                          <svg
                            className="pointer-events-none absolute inset-0 h-full w-full"
                            viewBox="0 0 100 100"
                            preserveAspectRatio="none"
                            aria-hidden
                          >
                            {fadePaths.fadeInShadePath && (
                              <path
                                d={fadePaths.fadeInShadePath}
                                fill="rgb(6 7 13 / 0.55)"
                              />
                            )}
                            {fadePaths.fadeInLinePath && (
                              <path
                                d={fadePaths.fadeInLinePath}
                                fill="none"
                                stroke="#22d3ee"
                                strokeWidth="2"
                                vectorEffect="non-scaling-stroke"
                              />
                            )}
                            {fadePaths.fadeOutShadePath && (
                              <path
                                d={fadePaths.fadeOutShadePath}
                                fill="rgb(6 7 13 / 0.55)"
                              />
                            )}
                            {fadePaths.fadeOutLinePath && (
                              <path
                                d={fadePaths.fadeOutLinePath}
                                fill="none"
                                stroke="#a78bfa"
                                strokeWidth="2"
                                vectorEffect="non-scaling-stroke"
                              />
                            )}
                          </svg>
                        )}

                        {isPlayheadInside && (
                          <div
                            className="pointer-events-none absolute inset-y-0 w-0.5 bg-cyan-300 shadow-[0_0_8px_rgb(34_211_238)]"
                            style={{
                              left: `${Math.min(100, Math.max(0, ((position - clip.start) / Math.max(0.01, clip.duration)) * 100))}%`,
                            }}
                          />
                        )}
                      </div>

                      {/* Song Card Footer Meta + BPM Compatibility */}
                      <div className="mt-2.5 flex items-center justify-between text-[11px] text-fg-subtle">
                        <span className="font-mono text-fg-muted">
                          {clip.duration.toFixed(1)}s · @{clip.start.toFixed(1)}s
                        </span>
                        <span className="font-mono text-cyan-200/90">
                          Vol {Math.round(clip.gain * 100)}%
                        </span>
                      </div>
                      {(() => {
                        const cardBpm = asset ? getEffectiveAssetBpm(asset) : null;
                        const compat = assessBpmCompatibility(cardBpm, beatGrid.bpm);
                        const ratio = getClipTempoRatio(clip);
                        const matched = Boolean(clip.syncToProjectBpm) || isClipTempoStretched(clip);
                        return (
                          <div className="mt-2 flex flex-wrap items-center justify-between gap-1 border-t border-white/5 pt-2 text-[10px]">
                            <span className="font-mono text-violet-200">
                              {cardBpm ? formatBpm(cardBpm) : 'BPM ?'}
                              {matched ? ` → ${ratio.toFixed(2)}×` : ''}
                            </span>
                            {cardBpm !== null && (
                              <span
                                data-testid="simple-clip-bpm-compat"
                                className={cn(
                                  'rounded-full px-2 py-0.5 font-medium',
                                  compat.status === 'exact'
                                    ? 'bg-cyan-400/15 text-cyan-200'
                                    : compat.status === 'good'
                                      ? 'bg-violet-400/15 text-violet-200'
                                      : 'bg-amber-400/15 text-amber-200',
                                )}
                              >
                                {compat.label}
                              </span>
                            )}
                          </div>
                        );
                      })()}
                    </div>

                    {/* Crossfade Bridge between Adjacent Songs */}
                    {nextClip && pairKey && (
                      <div className="flex flex-col items-center gap-1.5">
                        <button
                          type="button"
                          data-testid={`simple-crossfade-bridge-${idx}`}
                          onClick={() =>
                            setActiveCrossfadePairKey((prev) =>
                              prev === pairKey ? null : pairKey,
                            )
                          }
                          title="Add or adjust smooth crossfade between these two songs"
                          className={cn(
                            'inline-flex flex-col items-center gap-1 rounded-xl border px-3 py-2 text-[11px] font-semibold transition',
                            isCrossfadeActive
                              ? 'border-cyan-300/60 bg-cyan-400/15 text-cyan-100'
                              : 'border-white/10 bg-ink-900/75 text-fg-muted hover:border-violet-400/40 hover:text-fg',
                          )}
                        >
                          <Blend className="size-4 text-violet-300" aria-hidden />
                          <span>
                            {isCrossfadeActive
                              ? `${overlapSec.toFixed(1)}s Blend`
                              : 'Crossfade'}
                          </span>
                        </button>

                        {activeCrossfadePairKey === pairKey && (
                          <div
                            data-testid="simple-crossfade-popover"
                            className="flex flex-col gap-2 rounded-xl border border-violet-400/35 bg-ink-850 p-3 shadow-xl"
                          >
                            <p className="text-[11px] font-semibold text-fg">
                              Smooth Equal-Power Crossfade
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              {[0, 0.5, 1, 2, 3].map((sec) => (
                                <button
                                  key={sec}
                                  type="button"
                                  data-testid={`simple-crossfade-preset-${sec}`}
                                  disabled={sec > 0 && sec > maxCrossfade + 0.01}
                                  onClick={() => {
                                    onSetSimpleCrossfade(clip.id, nextClip.id, sec);
                                    setActiveCrossfadePairKey(null);
                                  }}
                                  className={cn(
                                    'rounded-lg px-2.5 py-1 text-xs font-medium ring-1 transition ring-inset disabled:opacity-35',
                                    Math.abs(overlapSec - sec) < 0.08
                                      ? 'bg-brand-gradient text-white ring-transparent'
                                      : 'bg-white/[0.05] text-fg-muted ring-white/10 hover:text-fg',
                                  )}
                                >
                                  {sec === 0 ? 'Off' : `${sec}s`}
                                </button>
                              ))}
                            </div>
                            <div className="border-t border-white/10 pt-2">
                              <p className="mb-1.5 text-[10px] font-medium text-fg-subtle">
                                Beat-Matched Transitions ({beatGrid.bpm} BPM)
                              </p>
                              <div className="flex flex-wrap gap-1.5">
                                {beatCrossfadePresets.map((preset) => (
                                  <button
                                    key={preset.beats}
                                    type="button"
                                    data-testid={`simple-crossfade-beat-preset-${preset.beats}`}
                                    disabled={preset.durationSec > maxCrossfade + 0.01}
                                    onClick={() => {
                                      onSetSimpleCrossfade(
                                        clip.id,
                                        nextClip.id,
                                        preset.durationSec,
                                      );
                                      setActiveCrossfadePairKey(null);
                                    }}
                                    className={cn(
                                      'rounded-lg px-2.5 py-1 text-xs font-medium ring-1 transition ring-inset disabled:opacity-35',
                                      Math.abs(overlapSec - preset.durationSec) < 0.08
                                        ? 'bg-cyan-400/25 text-cyan-100 ring-cyan-300/60'
                                        : 'bg-white/[0.05] text-cyan-200 ring-white/10 hover:bg-cyan-400/15',
                                    )}
                                  >
                                    {preset.label} ({preset.durationSec.toFixed(1)}s)
                                  </button>
                                ))}
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </Fragment>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* 3. Beginner-Friendly Selected Song Controls (Volume, Trim, Fades, Split, Remove) */}
      {selectedClip && (
        <section
          aria-label="Selected Song Controls"
          data-testid="simple-song-editor"
          className="panel overflow-hidden"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/5 bg-ink-850/75 px-5 py-3.5">
            <div className="flex items-center gap-2.5">
              <Sparkles className="size-4 text-cyan-300" aria-hidden />
              <h3 className="font-display text-sm font-semibold text-fg">
                2. Edit Selected Song:{' '}
                <span className="text-cyan-200">{selectedClip.name}</span>
              </h3>
              <Badge tone="violet">
                {selectedClip.duration.toFixed(2)}s
              </Badge>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                data-testid="simple-split-button"
                disabled={!canSplit}
                title={
                  canSplit
                    ? 'Split this song into two parts at the current playhead position'
                    : 'Move the Mix Preview slider inside this song to split it'
                }
                leftIcon={<Scissors className="size-3.5" />}
                onClick={onSplitSelectedClip}
              >
                Split at Playhead
              </Button>
              <Button
                size="sm"
                variant="danger"
                data-testid="simple-remove-clip-button"
                title="Remove this song from your mix (keeps original file in library)"
                leftIcon={<Trash2 className="size-3.5" />}
                onClick={() => onRemoveClip(selectedClip.id)}
              >
                Remove from Mix
              </Button>
            </div>
          </div>

          <div className="grid gap-5 p-5 md:grid-cols-2 lg:grid-cols-4">
            {/* Beginner-Friendly Match Mix Tempo Card */}
            {(() => {
              const selBpm = selectedAsset ? getEffectiveAssetBpm(selectedAsset) : null;
              const compat = assessBpmCompatibility(selBpm, beatGrid.bpm);
              const isSynced = Boolean(selectedClip.syncToProjectBpm);
              const ratio = getClipTempoRatio(selectedClip);
              return (
                <div className="rounded-xl border border-violet-400/20 bg-violet-500/[0.06] p-4">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-fg">Match Mix Tempo</span>
                    {selBpm !== null && (
                      <span
                        data-testid="simple-selected-bpm-compat"
                        className={cn(
                          'rounded-full px-2 py-0.5 text-[10px] font-medium',
                          compat.status === 'exact'
                            ? 'bg-cyan-400/15 text-cyan-200'
                            : compat.status === 'good'
                              ? 'bg-violet-400/15 text-violet-200'
                              : 'bg-amber-400/15 text-amber-200',
                        )}
                      >
                        {compat.label}
                      </span>
                    )}
                  </div>

                  <p className="mt-2 font-mono text-[11px] text-fg-muted">
                    Song: {selBpm ? formatBpm(selBpm) : 'BPM unknown'} · Mix: {beatGrid.bpm} BPM
                  </p>

                  <label className="mt-3 flex cursor-pointer items-center justify-between gap-2 rounded-lg bg-ink-900/75 px-3 py-2 text-xs ring-1 ring-white/10">
                    <span className="font-medium text-fg">
                      {isSynced ? `Matched (${ratio.toFixed(2)}×)` : 'Match Mix Tempo'}
                    </span>
                    <input
                      type="checkbox"
                      data-testid="simple-match-tempo-toggle"
                      disabled={selBpm === null}
                      checked={isSynced}
                      onChange={(e) =>
                        onUpdateClipTempo(
                          selectedClip.id,
                          {
                            syncToProjectBpm: e.target.checked,
                            preservePitch: true,
                          },
                          e.target.checked
                            ? `Match "${selectedClip.name}" to ${beatGrid.bpm} BPM`
                            : `Restore "${selectedClip.name}" original tempo`,
                        )
                      }
                      className="size-4 cursor-pointer accent-cyan-300 disabled:cursor-not-allowed"
                    />
                  </label>

                  <p className="mt-2 text-[11px] text-fg-subtle">
                    Adjusts song speed to {beatGrid.bpm} BPM while preserving original musical pitch.
                  </p>

                  {selBpm !== null && !compat.withinSafeRange && (
                    <p
                      data-testid="simple-tempo-warning"
                      className="mt-2 flex items-start gap-1.5 text-[10px] text-amber-200"
                    >
                      <AlertTriangle className="mt-0.5 size-3 shrink-0 text-amber-300" aria-hidden />
                      <span>
                        Large BPM gap ({compat.percentDiff}%): clamped to safe 0.75×–1.25× range.
                      </span>
                    </p>
                  )}
                </div>
              );
            })()}

            {/* Song Volume */}
            <div className="rounded-xl border border-white/5 bg-ink-900/55 p-4">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-fg">Song Volume</span>
                <span
                  data-testid="simple-clip-volume-value"
                  className="font-mono text-cyan-200"
                >
                  {Math.round(selectedClip.gain * 100)}%
                </span>
              </div>
              <input
                type="range"
                aria-label="Selected song volume"
                data-testid="simple-clip-volume-slider"
                min={0}
                max={1.5}
                step={0.05}
                value={selectedClip.gain}
                onChange={(e) =>
                  onUpdateSimpleClip(
                    selectedClip.id,
                    { gain: Number(e.target.value) },
                    `Adjust volume of "${selectedClip.name}"`,
                  )
                }
                className="mt-3 h-1.5 w-full cursor-pointer accent-violet-400"
              />
              <p className="mt-2 text-[11px] text-fg-subtle">
                Make this song louder or softer in your mix.
              </p>
            </div>

            {/* Trim Start & Trim End */}
            {(() => {
              const bounds = getClipSourceBounds(selectedClip);
              const assetDur = Math.max(
                bounds.sourceEnd,
                selectedAsset?.durationSec ?? bounds.sourceEnd,
              );
              return (
                <div className="rounded-xl border border-white/5 bg-ink-900/55 p-4">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-fg">Trim Song</span>
                    <span
                      data-testid="simple-clip-trim-value"
                      className="font-mono text-cyan-200"
                    >
                      {bounds.sourceStart.toFixed(1)}s – {bounds.sourceEnd.toFixed(1)}s
                    </span>
                  </div>
                  <div className="mt-2.5 space-y-2">
                    <label className="flex items-center gap-2 text-[11px] text-fg-muted">
                      <span className="w-10">Start</span>
                      <input
                        type="range"
                        aria-label="Trim song start"
                        data-testid="simple-clip-trim-start"
                        min={0}
                        max={Math.max(0, bounds.sourceEnd - MIN_CLIP_DURATION_SEC)}
                        step={0.1}
                        value={bounds.sourceStart}
                        onChange={(e) =>
                          onUpdateSimpleClip(
                            selectedClip.id,
                            { sourceStart: Number(e.target.value) },
                            `Trim start of "${selectedClip.name}"`,
                          )
                        }
                        className="h-1.5 flex-1 cursor-pointer accent-cyan-300"
                      />
                    </label>
                    <label className="flex items-center gap-2 text-[11px] text-fg-muted">
                      <span className="w-10">End</span>
                      <input
                        type="range"
                        aria-label="Trim song end"
                        data-testid="simple-clip-trim-end"
                        min={Math.min(assetDur, bounds.sourceStart + MIN_CLIP_DURATION_SEC)}
                        max={assetDur}
                        step={0.1}
                        value={bounds.sourceEnd}
                        onChange={(e) =>
                          onUpdateSimpleClip(
                            selectedClip.id,
                            { sourceEnd: Number(e.target.value) },
                            `Trim end of "${selectedClip.name}"`,
                          )
                        }
                        className="h-1.5 flex-1 cursor-pointer accent-cyan-300"
                      />
                    </label>
                  </div>
                </div>
              );
            })()}

            {/* Fade In & Fade Out */}
            <div className="rounded-xl border border-white/5 bg-ink-900/55 p-4">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-fg">Fade In &amp; Fade Out</span>
                <span
                  data-testid="simple-clip-fades-value"
                  className="font-mono text-cyan-200"
                >
                  {selectedClip.fadeIn.duration.toFixed(1)}s /{' '}
                  {selectedClip.fadeOut.duration.toFixed(1)}s
                </span>
              </div>
              <div className="mt-2.5 space-y-2">
                <label className="flex items-center gap-2 text-[11px] text-fg-muted">
                  <span className="w-14">Fade In</span>
                  <input
                    type="range"
                    aria-label="Simple song fade-in"
                    data-testid="simple-clip-fade-in"
                    min={0}
                    max={Math.max(0.1, roundTimeSec(selectedClip.duration / 2))}
                    step={0.1}
                    value={selectedClip.fadeIn.duration}
                    onChange={(e) =>
                      onUpdateSimpleClip(
                        selectedClip.id,
                        { fadeInSec: Number(e.target.value) },
                        `Adjust fade-in of "${selectedClip.name}"`,
                      )
                    }
                    className="h-1.5 flex-1 cursor-pointer accent-cyan-300"
                  />
                </label>
                <label className="flex items-center gap-2 text-[11px] text-fg-muted">
                  <span className="w-14">Fade Out</span>
                  <input
                    type="range"
                    aria-label="Simple song fade-out"
                    data-testid="simple-clip-fade-out"
                    min={0}
                    max={Math.max(0.1, roundTimeSec(selectedClip.duration / 2))}
                    step={0.1}
                    value={selectedClip.fadeOut.duration}
                    onChange={(e) =>
                      onUpdateSimpleClip(
                        selectedClip.id,
                        { fadeOutSec: Number(e.target.value) },
                        `Adjust fade-out of "${selectedClip.name}"`,
                      )
                    }
                    className="h-1.5 flex-1 cursor-pointer accent-violet-400"
                  />
                </label>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* 4. Streamlined Export Mix Card (reuses exact same M6 Export Pipeline) */}
      <ExportPanel
        project={project}
        simplified
        onReimportExportedFile={onReimportExportedFile}
      />
    </div>
  );
}
