import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  AlertTriangle,
  AudioWaveform,
  Blend,
  Grid,
  Hand,
  Loader2,
  Magnet,
  Pause,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Scissors,
  Square,
  Trash2,
  Undo2,
  Volume2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  AudioAssetRecord,
  BeatGridDivision,
  EffectSpec,
  ProjectBeatGridSettings,
  ProjectClip,
  ProjectRecord,
  ProjectTrack,
} from '@/types/project';
import type { EngineSnapshot } from '@/audio-engine/types';
import { formatGainDb, resolveTrackGains } from '@/audio-engine/mixMath';
import { Button } from '@/components/common/Button';
import { Badge } from '@/components/common/Badge';
import { IconButton } from '@/components/common/IconButton';
import { ClipWaveform } from './ClipWaveform';
import { ClipPropertiesPanel } from './ClipPropertiesPanel';
import { CrossfadeTransitionBar } from './CrossfadeTransitionBar';
import { EffectsPanel } from './EffectsPanel';
import {
  canSplitClipAtPlayhead,
  findTrackTransitionPairs,
  getClipSourceBounds,
  MIN_CLIP_DURATION_SEC,
  MIXORA_ASSET_DRAG_MIME,
  roundTimeSec,
  type ApplyCrossfadeOptions,
  type ClipPropertyPatch,
  type ClipTempoPatch,
} from '@/lib/timelineEditing';
import {
  computeTapTempo,
  generateBeatGridLines,
  getClipPreservePitch,
  getClipTempoRatio,
  getProjectBeatGrid,
  isClipTempoStretched,
  snapTimeToBeatGrid,
} from '@/lib/beatGrid';
import { buildFadeCurveSvgPaths } from '@/lib/fadeCurveSvg';
import { formatTimecode, pluralize } from '@/lib/format';
import { cn } from '@/lib/cn';

const MIN_PX_PER_SEC = 20;
const MAX_PX_PER_SEC = 240;
const DEFAULT_PX_PER_SEC = 64;
const ZOOM_STEP_PX = 16;

interface ProjectMixPlaybackPanelProps {
  project: ProjectRecord;
  assets: AudioAssetRecord[];
  selectedAsset: AudioAssetRecord | null;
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
  onTrackVolumeChange: (trackId: string, volume: number) => void;
  onTrackPanChange: (trackId: string, pan: number) => void;
  onTrackMuteToggle: (trackId: string) => void;
  onTrackSoloToggle: (trackId: string) => void;
  onAddTrack: () => void;
  onAddClipToTrack: (
    trackId: string,
    asset: AudioAssetRecord,
    options?: {
      startSec?: number;
      gain?: number;
      fadeInSec?: number;
      fadeOutSec?: number;
    },
  ) => void;
  onBeginClipGesture: (label: string) => void;
  onMoveClipPreview: (clipId: string, target: { start?: number; trackId?: string }) => void;
  onTrimClipLeftPreview: (clipId: string, newTimelineStart: number) => void;
  onTrimClipRightPreview: (clipId: string, newDurationSec: number, assetDurationSec: number) => void;
  onCommitClipGesture: () => void;
  onSplitSelectedClip: () => void;
  onRemoveClip: (clipId: string) => void;
  onApplyClipProperties: (
    clipId: string,
    patch: ClipPropertyPatch,
  ) => { valid: boolean; error?: string };
  onUpdateBeatGrid: (patch: Partial<ProjectBeatGridSettings>, historyLabel?: string) => void;
  onUpdateClipTempo: (clipId: string, patch: ClipTempoPatch, historyLabel?: string) => void;
  onAlignClipToBeat: (clipId: string) => void;
  onApplyCrossfade: (
    leadingClipId: string,
    trailingClipId: string,
    options?: ApplyCrossfadeOptions,
  ) => void;
  onUpdateTrackEffects: (trackId: string, effects: EffectSpec[], label?: string) => void;
  onUpdateMasterEffects: (effects: EffectSpec[], label?: string) => void;
}

type ActiveGesture =
  | {
      kind: 'move';
      clipId: string;
      initialClientX: number;
      initialStartSec: number;
    }
  | {
      kind: 'trim-left';
      clipId: string;
      initialClientX: number;
      initialStartSec: number;
    }
  | {
      kind: 'trim-right';
      clipId: string;
      initialClientX: number;
      initialStartSec: number;
      initialDurationSec: number;
      assetDurationSec: number;
    };

/**
 * Interactive Visual Timeline Editor & Multi-Track Playback Panel (Milestones M3–M4).
 *
 * Features:
 * - Horizontal time ruler with seconds and minutes, dynamic tick spacing, and click-to-seek
 * - Horizontal scrolling and zoom in/out (`pxPerSec`)
 * - Multiple track lanes with track names, volume, mute, and solo controls
 * - Drag and drop audio assets from the library directly onto any track lane at a drop timestamp
 * - Drag existing clips horizontally across time and vertically between tracks
 * - Non-destructive left-edge and right-edge clip trim handles with live waveform slicing
 * - Selected clip highlighting, Split at Playhead action, Delete Clip action, and Undo/Redo toolbar
 * - Integrated Clip Properties Panel for numeric editing and validation
 */
export function ProjectMixPlaybackPanel({
  project,
  assets,
  selectedAsset,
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
  onTrackVolumeChange,
  onTrackPanChange,
  onTrackMuteToggle,
  onTrackSoloToggle,
  onAddTrack,
  onAddClipToTrack,
  onBeginClipGesture,
  onMoveClipPreview,
  onTrimClipLeftPreview,
  onTrimClipRightPreview,
  onCommitClipGesture,
  onSplitSelectedClip,
  onRemoveClip,
  onApplyClipProperties,
  onUpdateBeatGrid,
  onUpdateClipTempo,
  onAlignClipToBeat,
  onApplyCrossfade,
  onUpdateTrackEffects,
  onUpdateMasterEffects,
}: ProjectMixPlaybackPanelProps) {
  const [pxPerSec, setPxPerSec] = useState<number>(DEFAULT_PX_PER_SEC);
  const [targetTrackId, setTargetTrackId] = useState<string>(project.tracks[0]?.id ?? '');
  const [startSecInput, setStartSecInput] = useState<string>('0');
  const [clipGainInput, setClipGainInput] = useState<number>(1);
  const [fadeInInput, setFadeInInput] = useState<string>('0');
  const [fadeOutInput, setFadeOutInput] = useState<string>('0');
  const [dragOverTrackId, setDragOverTrackId] = useState<string | null>(null);
  const [activeGesture, setActiveGesture] = useState<ActiveGesture | null>(null);
  const tapTimestampsRef = useRef<number[]>([]);

  const beatGrid = useMemo(() => getProjectBeatGrid(project), [project]);
  const [bpmDraft, setBpmDraft] = useState<string>(String(beatGrid.bpm));

  useEffect(() => {
    setBpmDraft(String(beatGrid.bpm));
  }, [beatGrid.bpm]);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const trackLaneRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const assetsById = useMemo(() => {
    const map = new Map<string, AudioAssetRecord>();
    for (const a of assets) map.set(a.id, a);
    return map;
  }, [assets]);

  const clipsList = Object.values(project.clips);
  const selectedClip = selectedClipId ? (project.clips[selectedClipId] ?? null) : null;
  const selectedClipAsset = selectedClip ? assetsById.get(selectedClip.assetId) : undefined;

  const duration = snapshot.duration;
  const isPlaying = snapshot.state === 'playing';
  const isLoading = snapshot.state === 'loading';
  const effectiveGains = resolveTrackGains(project.tracks);

  const canSplit = canSplitClipAtPlayhead(selectedClip, position);

  // Timeline span in seconds (minimum 20s, always leaves breathing room after the last clip)
  const timelineSpanSec = Math.max(20, Math.ceil((duration + 6) / 5) * 5);
  const timelineWidthPx = Math.max(640, Math.round(timelineSpanSec * pxPerSec));
  const playheadLeftPx = Math.min(timelineWidthPx, Math.max(0, position * pxPerSec));

  const activeTargetTrackId = project.tracks.some((t) => t.id === targetTrackId)
    ? targetTrackId
    : (project.tracks[0]?.id ?? '');

  // Pointer drag / trim window listeners (coalesced into a single undo entry on mouseup)
  useEffect(() => {
    if (!activeGesture) return;

    const handleMouseMove = (e: MouseEvent) => {
      const deltaPx = e.clientX - activeGesture.initialClientX;
      const deltaSec = deltaPx / pxPerSec;
      const bypassSnap = e.altKey;

      if (activeGesture.kind === 'move') {
        const rawNextStart = Math.max(0, activeGesture.initialStartSec + deltaSec);
        const nextStart = snapTimeToBeatGrid(rawNextStart, beatGrid, { bypass: bypassSnap });
        // Detect if pointer moved vertically over a different track lane
        let hoveredTrackId: string | undefined;
        for (const [tid, el] of Object.entries(trackLaneRefs.current)) {
          if (!el) continue;
          const rect = el.getBoundingClientRect();
          if (e.clientY >= rect.top && e.clientY <= rect.bottom) {
            hoveredTrackId = tid;
            break;
          }
        }
        onMoveClipPreview(activeGesture.clipId, {
          start: nextStart,
          trackId: hoveredTrackId,
        });
      } else if (activeGesture.kind === 'trim-left') {
        const rawTimelineStart = Math.max(0, activeGesture.initialStartSec + deltaSec);
        const nextTimelineStart = snapTimeToBeatGrid(rawTimelineStart, beatGrid, {
          bypass: bypassSnap,
        });
        onTrimClipLeftPreview(activeGesture.clipId, nextTimelineStart);
      } else if (activeGesture.kind === 'trim-right') {
        const rawRightEdge = activeGesture.initialStartSec + activeGesture.initialDurationSec + deltaSec;
        const snappedRightEdge = snapTimeToBeatGrid(rawRightEdge, beatGrid, {
          bypass: bypassSnap,
        });
        const nextDuration = roundTimeSec(
          Math.max(MIN_CLIP_DURATION_SEC, snappedRightEdge - activeGesture.initialStartSec),
        );
        onTrimClipRightPreview(
          activeGesture.clipId,
          nextDuration,
          activeGesture.assetDurationSec,
        );
      }
    };

    const handleMouseUp = () => {
      setActiveGesture(null);
      onCommitClipGesture();
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [
    activeGesture,
    beatGrid,
    onCommitClipGesture,
    onMoveClipPreview,
    onTrimClipLeftPreview,
    onTrimClipRightPreview,
    pxPerSec,
  ]);

  const handleStartMoveGesture = (e: ReactMouseEvent, clip: ProjectClip) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    onSelectClip(clip.id);
    onBeginClipGesture(`Move "${clip.name}"`);
    setActiveGesture({
      kind: 'move',
      clipId: clip.id,
      initialClientX: e.clientX,
      initialStartSec: clip.start,
    });
  };

  const handleStartTrimLeftGesture = (e: ReactMouseEvent, clip: ProjectClip) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    onSelectClip(clip.id);
    onBeginClipGesture(`Trim start of "${clip.name}"`);
    setActiveGesture({
      kind: 'trim-left',
      clipId: clip.id,
      initialClientX: e.clientX,
      initialStartSec: clip.start,
    });
  };

  const handleStartTrimRightGesture = (e: ReactMouseEvent, clip: ProjectClip) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    onSelectClip(clip.id);
    const assetDur =
      assetsById.get(clip.assetId)?.durationSec ?? clip.offset + clip.duration;
    onBeginClipGesture(`Trim end of "${clip.name}"`);
    setActiveGesture({
      kind: 'trim-right',
      clipId: clip.id,
      initialClientX: e.clientX,
      initialStartSec: clip.start,
      initialDurationSec: clip.duration,
      assetDurationSec: assetDur,
    });
  };

  const handleRulerClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const clickX = Math.max(0, e.clientX - rect.left);
    const targetSec = roundTimeSec(clickX / pxPerSec);
    onSeek(targetSec);
  };

  const handleTrackDragOver = (e: DragEvent<HTMLDivElement>, trackId: string) => {
    const types = Array.from(e.dataTransfer?.types ?? []);
    if (types.includes(MIXORA_ASSET_DRAG_MIME) || types.includes('text/plain')) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      if (dragOverTrackId !== trackId) setDragOverTrackId(trackId);
    }
  };

  const handleTrackDragLeave = (trackId: string) => {
    if (dragOverTrackId === trackId) setDragOverTrackId(null);
  };

  const handleTrackDrop = (e: DragEvent<HTMLDivElement>, trackId: string) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverTrackId(null);

    const assetId =
      e.dataTransfer.getData(MIXORA_ASSET_DRAG_MIME) ||
      e.dataTransfer.getData('text/plain');
    const asset = assetId ? assetsById.get(assetId) : undefined;
    if (!asset) return;

    const laneEl = trackLaneRefs.current[trackId];
    let dropStartSec = 0;
    if (laneEl) {
      const rect = laneEl.getBoundingClientRect();
      const offsetX = Math.max(0, e.clientX - rect.left);
      dropStartSec = snapTimeToBeatGrid(offsetX / pxPerSec, beatGrid, { bypass: e.altKey });
    }

    onAddClipToTrack(trackId, asset, {
      startSec: dropStartSec,
      gain: 1,
      fadeInSec: 0,
      fadeOutSec: 0,
    });
  };

  const handlePlaceSelectedAsset = () => {
    const assetToUse = selectedAsset ?? assets[0] ?? null;
    if (!assetToUse || !activeTargetTrackId) return;
    const rawStartSec = Math.max(0, Number.parseFloat(startSecInput) || 0);
    const startSec = snapTimeToBeatGrid(rawStartSec, beatGrid);
    const fadeInSec = Math.max(0, Number.parseFloat(fadeInInput) || 0);
    const fadeOutSec = Math.max(0, Number.parseFloat(fadeOutInput) || 0);
    onAddClipToTrack(activeTargetTrackId, assetToUse, {
      startSec,
      gain: clipGainInput,
      fadeInSec,
      fadeOutSec,
    });
  };

  const handleTapTempo = () => {
    const now = performance.now();
    const list = [...tapTimestampsRef.current, now].slice(-8);
    tapTimestampsRef.current = list;
    const tapped = computeTapTempo(list);
    if (tapped !== null) {
      setBpmDraft(String(tapped));
      onUpdateBeatGrid({ bpm: tapped }, `Tap Tempo (${tapped} BPM)`);
    }
  };

  const handleCommitBpmDraft = () => {
    const parsed = Number.parseFloat(bpmDraft);
    if (!Number.isFinite(parsed) || parsed < 40 || parsed > 240) {
      setBpmDraft(String(beatGrid.bpm));
      return;
    }
    const rounded = Math.round(parsed * 10) / 10;
    setBpmDraft(String(rounded));
    if (Math.abs(rounded - beatGrid.bpm) > 1e-4) {
      onUpdateBeatGrid({ bpm: rounded }, `Set Project BPM to ${rounded}`);
    }
  };

  // Compute ruler major ticks based on current zoom level
  const rulerTicks = useMemo(() => {
    const majorStepSec = pxPerSec >= 120 ? 1 : pxPerSec >= 55 ? 2 : pxPerSec >= 30 ? 5 : 10;
    const ticks: number[] = [];
    for (let s = 0; s <= timelineSpanSec; s += majorStepSec) {
      ticks.push(s);
    }
    return ticks;
  }, [timelineSpanSec, pxPerSec]);

  // Compute visual beat grid lines adapted to timeline zoom
  const beatGridLines = useMemo(() => {
    if (!beatGrid.showGrid) return [];
    return generateBeatGridLines({
      durationSec: timelineSpanSec,
      bpm: beatGrid.bpm,
      beatsPerBar: beatGrid.beatsPerBar,
      pxPerSec,
    });
  }, [beatGrid.showGrid, beatGrid.bpm, beatGrid.beatsPerBar, timelineSpanSec, pxPerSec]);

  const assetErrorsList = Object.entries(snapshot.assetErrors);

  return (
    <div className="flex flex-col gap-6">
      <section
        aria-label="Project Multi-Track Timeline Editor"
        data-testid="project-mix-engine-panel"
        className="panel overflow-hidden"
      >
        {/* Top Transport & Editing Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/5 bg-ink-850/90 px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-xl bg-brand-gradient text-white shadow-glow">
              <AudioWaveform className="size-5" aria-hidden />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-display text-base font-semibold text-fg">
                  Project Timeline & Mix Engine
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
                {pluralize(project.tracks.length, 'track')} · {pluralize(clipsList.length, 'clip')} ·{' '}
                Duration {formatTimecode(duration)}
              </p>
            </div>
          </div>

          {/* Transport buttons & Time display */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="primary"
                data-testid="engine-play-pause"
                disabled={clipsList.length === 0 || isLoading}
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
                disabled={clipsList.length === 0 || (snapshot.state === 'stopped' && position === 0)}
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
                disabled={clipsList.length === 0}
                onClick={onRestart}
              />
            </div>

            {/* Timecode readout */}
            <div className="flex items-center gap-1.5 rounded-xl bg-ink-900/85 px-3.5 py-2 font-mono text-xs ring-1 ring-white/10">
              <span data-testid="engine-current-time" className="font-semibold text-cyan-200">
                {formatTimecode(position)}
              </span>
              <span className="text-fg-subtle">/</span>
              <span data-testid="engine-total-duration" className="text-fg-muted">
                {formatTimecode(duration)}
              </span>
            </div>

            {/* Master Volume */}
            <div className="flex items-center gap-2 rounded-xl bg-ink-900/70 px-3 py-1.5 ring-1 ring-white/5">
              <Volume2 className="size-4 text-violet-300" aria-hidden />
              <label className="flex items-center gap-2 text-xs text-fg-muted">
                <span className="font-medium">Master</span>
                <input
                  type="range"
                  aria-label="Master volume"
                  data-testid="engine-master-volume"
                  min={0}
                  max={1.5}
                  step={0.01}
                  value={project.master.volume}
                  onChange={(e) => onMasterVolumeChange(Number(e.target.value))}
                  className="h-1.5 w-24 cursor-pointer accent-violet-400"
                />
              </label>
              <span
                data-testid="engine-master-db"
                className="w-14 text-right font-mono text-[11px] text-fg-subtle"
              >
                {formatGainDb(project.master.volume)}
              </span>
            </div>
          </div>
        </div>

        {/* Editing Action Bar: Undo/Redo, Split, Delete, Timeline Seek & Zoom */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/5 bg-ink-900/70 px-5 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              data-testid="timeline-undo-button"
              disabled={!canUndo}
              title={undoLabel ? `Undo: ${undoLabel} (Ctrl+Z)` : 'Undo (Ctrl+Z)'}
              leftIcon={<Undo2 className="size-3.5" />}
              onClick={onUndo}
            >
              Undo
            </Button>
            <Button
              size="sm"
              variant="secondary"
              data-testid="timeline-redo-button"
              disabled={!canRedo}
              title={redoLabel ? `Redo: ${redoLabel} (Ctrl+Shift+Z)` : 'Redo (Ctrl+Shift+Z)'}
              leftIcon={<Redo2 className="size-3.5" />}
              onClick={onRedo}
            >
              Redo
            </Button>

            <span className="mx-1 h-5 w-px bg-white/10" aria-hidden />

            <Button
              size="sm"
              variant="secondary"
              data-testid="timeline-split-button"
              disabled={!canSplit}
              title={
                canSplit
                  ? 'Split selected clip at the current playhead position'
                  : 'Select a clip and place the playhead inside it to split'
              }
              leftIcon={<Scissors className="size-3.5" />}
              onClick={onSplitSelectedClip}
            >
              Split Clip
            </Button>

            <Button
              size="sm"
              variant="ghost"
              data-testid="timeline-delete-clip-button"
              disabled={!selectedClip}
              title={
                selectedClip
                  ? `Delete clip "${selectedClip.name}" from timeline`
                  : 'Select a clip on the timeline to delete it'
              }
              leftIcon={<Trash2 className="size-3.5" />}
              onClick={() => selectedClip && onRemoveClip(selectedClip.id)}
            >
              Delete Clip
            </Button>
          </div>

          {/* Seek & Zoom Controls */}
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-fg-subtle">Playhead</span>
              <input
                type="range"
                aria-label="Seek project timeline"
                data-testid="engine-seek-slider"
                min={0}
                max={Math.max(0.01, duration)}
                step={0.05}
                disabled={duration <= 0}
                value={Math.min(position, Math.max(0.01, duration))}
                onChange={(e) => onSeek(Number(e.target.value))}
                className="h-1.5 w-32 cursor-pointer accent-cyan-300 sm:w-44"
              />
            </div>

            <div className="flex items-center gap-1.5 rounded-xl bg-ink-850/90 px-2.5 py-1 ring-1 ring-white/5">
              <IconButton
                size="sm"
                label="Zoom out timeline"
                data-testid="timeline-zoom-out"
                icon={<ZoomOut className="size-4" />}
                disabled={pxPerSec <= MIN_PX_PER_SEC}
                onClick={() => setPxPerSec((z) => Math.max(MIN_PX_PER_SEC, z - ZOOM_STEP_PX))}
              />
              <input
                type="range"
                aria-label="Timeline zoom"
                data-testid="timeline-zoom-slider"
                min={MIN_PX_PER_SEC}
                max={MAX_PX_PER_SEC}
                step={4}
                value={pxPerSec}
                onChange={(e) => setPxPerSec(Number(e.target.value))}
                className="h-1.5 w-20 cursor-pointer accent-violet-400"
              />
              <IconButton
                size="sm"
                label="Zoom in timeline"
                data-testid="timeline-zoom-in"
                icon={<ZoomIn className="size-4" />}
                disabled={pxPerSec >= MAX_PX_PER_SEC}
                onClick={() => setPxPerSec((z) => Math.min(MAX_PX_PER_SEC, z + ZOOM_STEP_PX))}
              />
              <span
                data-testid="timeline-zoom-readout"
                className="w-14 text-right font-mono text-[10px] text-fg-subtle"
              >
                {pxPerSec} px/s
              </span>
            </div>
          </div>
        </div>

        {/* Asset load / decode error notices */}
        {assetErrorsList.length > 0 && (
          <div className="border-b border-rose-400/20 bg-rose-500/10 px-5 py-3">
            {assetErrorsList.map(([assetId, msg]) => (
              <p
                key={assetId}
                role="alert"
                data-testid="engine-asset-error"
                className="flex items-center gap-2 text-xs text-rose-200"
              >
                <AlertTriangle className="size-4 shrink-0 text-rose-300" aria-hidden />
                <span>{msg}</span>
              </p>
            ))}
          </div>
        )}

        {/* M8.2–M8.3 Studio Beat Grid, Project BPM, Tap Tempo & Snapping Toolbar */}
        <div
          data-testid="studio-beat-grid-toolbar"
          className="flex flex-wrap items-center justify-between gap-3 border-b border-white/5 bg-ink-850/70 px-5 py-2.5"
        >
          <div className="flex flex-wrap items-center gap-2.5">
            <label className="flex items-center gap-1.5 text-xs text-fg-muted">
              <span className="font-semibold text-violet-200">Project BPM</span>
              <input
                type="number"
                aria-label="Project BPM"
                data-testid="studio-project-bpm-input"
                min={40}
                max={240}
                step={0.5}
                value={bpmDraft}
                onChange={(e) => setBpmDraft(e.target.value)}
                onBlur={handleCommitBpmDraft}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleCommitBpmDraft();
                }}
                className="h-8 w-20 rounded-lg border border-white/10 bg-ink-900/90 px-2.5 font-mono text-xs font-semibold text-cyan-200 outline-none focus:border-cyan-300"
              />
            </label>

            <Button
              size="sm"
              variant="secondary"
              data-testid="studio-tap-tempo-button"
              title="Click repeatedly on the beat to set Project BPM"
              leftIcon={<Hand className="size-3.5" />}
              onClick={handleTapTempo}
            >
              Tap Tempo
            </Button>

            <label className="flex items-center gap-1.5 text-xs text-fg-muted">
              <span>Beats/Bar</span>
              <select
                aria-label="Beats per bar"
                data-testid="studio-beats-per-bar-select"
                value={beatGrid.beatsPerBar}
                onChange={(e) =>
                  onUpdateBeatGrid({ beatsPerBar: Number(e.target.value) })
                }
                className="h-8 rounded-lg border border-white/10 bg-ink-900/90 px-2 font-mono text-xs text-fg outline-none focus:border-violet-400"
              >
                <option value={3}>3/4</option>
                <option value={4}>4/4</option>
                <option value={6}>6/8</option>
              </select>
            </label>

            <button
              type="button"
              aria-pressed={beatGrid.showGrid}
              data-testid="studio-show-grid-toggle"
              onClick={() => onUpdateBeatGrid({ showGrid: !beatGrid.showGrid })}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium ring-1 transition ring-inset',
                beatGrid.showGrid
                  ? 'bg-violet-500/20 text-violet-100 ring-violet-400/50'
                  : 'bg-ink-900/80 text-fg-muted ring-white/10 hover:text-fg',
              )}
            >
              <Grid className="size-3.5" aria-hidden />
              <span>Beat Grid</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              aria-pressed={beatGrid.snapEnabled}
              data-testid="studio-snap-toggle"
              title="Snap clip moves and trims to the beat grid (hold Alt to temporarily bypass)"
              onClick={() => onUpdateBeatGrid({ snapEnabled: !beatGrid.snapEnabled })}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium ring-1 transition ring-inset',
                beatGrid.snapEnabled
                  ? 'bg-cyan-400/20 text-cyan-100 ring-cyan-300/55'
                  : 'bg-ink-900/80 text-fg-muted ring-white/10 hover:text-fg',
              )}
            >
              <Magnet className="size-3.5" aria-hidden />
              <span>Snap: {beatGrid.snapEnabled ? 'On' : 'Off'}</span>
            </button>

            <select
              aria-label="Beat snap division"
              data-testid="studio-snap-division-select"
              value={beatGrid.snapDivision}
              onChange={(e) =>
                onUpdateBeatGrid({ snapDivision: e.target.value as BeatGridDivision })
              }
              className="h-8 rounded-lg border border-white/10 bg-ink-900/90 px-2 text-xs text-fg outline-none focus:border-cyan-300"
            >
              <option value="bar">Bar</option>
              <option value="beat">Beat</option>
              <option value="half-beat">Half Beat (1/2)</option>
              <option value="quarter-beat">Quarter Beat (1/4)</option>
            </select>

            <Button
              size="sm"
              variant="secondary"
              data-testid="studio-align-to-beat-button"
              disabled={!selectedClip}
              title={
                selectedClip
                  ? 'Align selected clip first beat to nearest beat grid line'
                  : 'Select a clip to align it to the beat grid'
              }
              leftIcon={<Magnet className="size-3.5" />}
              onClick={() => selectedClip && onAlignClipToBeat(selectedClip.id)}
            >
              Align to Beat
            </Button>

            {beatGrid.snapEnabled && (
              <span className="hidden text-[10px] text-fg-subtle xl:inline">
                Hold Alt to bypass snap
              </span>
            )}
          </div>
        </div>

        {/* M5 Crossfade Transition Control Bar */}
        <CrossfadeTransitionBar
          project={project}
          selectedClipId={selectedClipId}
          onApplyCrossfade={onApplyCrossfade}
        />

        {/* Quick Clip Placement Bar (in addition to dragging from library) */}
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-white/5 bg-ink-850/40 px-5 py-3.5">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <span className="block text-[11px] font-medium text-fg-subtle">
                Selected Audio Asset
              </span>
              <p className="mt-1 rounded-lg bg-ink-900/70 px-3 py-1.5 text-xs font-medium text-fg ring-1 ring-white/10">
                {selectedAsset?.fileName ?? assets[0]?.fileName ?? 'Import an audio file first'}
              </p>
            </div>

            <label className="block">
              <span className="block text-[11px] font-medium text-fg-subtle">Target Track</span>
              <select
                aria-label="Target track for clip"
                data-testid="place-clip-track-select"
                value={activeTargetTrackId}
                onChange={(e) => setTargetTrackId(e.target.value)}
                className="mt-1 h-8 rounded-lg border border-white/10 bg-ink-900/80 px-2.5 text-xs text-fg outline-none focus:border-violet-400"
              >
                {project.tracks.map((t, idx) => (
                  <option key={t.id} value={t.id}>
                    {idx + 1}. {t.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="block text-[11px] font-medium text-fg-subtle">Start (s)</span>
              <input
                type="number"
                aria-label="Clip start time in seconds"
                data-testid="place-clip-start-input"
                min={0}
                step={0.5}
                value={startSecInput}
                onChange={(e) => setStartSecInput(e.target.value)}
                className="mt-1 h-8 w-20 rounded-lg border border-white/10 bg-ink-900/80 px-2.5 font-mono text-xs text-fg outline-none focus:border-violet-400"
              />
            </label>

            <label className="block">
              <span className="block text-[11px] font-medium text-fg-subtle">Clip Vol</span>
              <input
                type="number"
                aria-label="Clip gain multiplier"
                data-testid="place-clip-gain-input"
                min={0}
                max={2}
                step={0.1}
                value={clipGainInput}
                onChange={(e) => setClipGainInput(Number(e.target.value))}
                className="mt-1 h-8 w-18 rounded-lg border border-white/10 bg-ink-900/80 px-2 font-mono text-xs text-fg outline-none focus:border-violet-400"
              />
            </label>

            <label className="block">
              <span className="block text-[11px] font-medium text-fg-subtle">Fade In (s)</span>
              <input
                type="number"
                aria-label="Clip fade-in seconds"
                data-testid="place-clip-fadein-input"
                min={0}
                step={0.25}
                value={fadeInInput}
                onChange={(e) => setFadeInInput(e.target.value)}
                className="mt-1 h-8 w-20 rounded-lg border border-white/10 bg-ink-900/80 px-2.5 font-mono text-xs text-fg outline-none focus:border-violet-400"
              />
            </label>

            <label className="block">
              <span className="block text-[11px] font-medium text-fg-subtle">Fade Out (s)</span>
              <input
                type="number"
                aria-label="Clip fade-out seconds"
                data-testid="place-clip-fadeout-input"
                min={0}
                step={0.25}
                value={fadeOutInput}
                onChange={(e) => setFadeOutInput(e.target.value)}
                className="mt-1 h-8 w-20 rounded-lg border border-white/10 bg-ink-900/80 px-2.5 font-mono text-xs text-fg outline-none focus:border-violet-400"
              />
            </label>

            <Button
              size="sm"
              variant="secondary"
              data-testid="place-clip-button"
              disabled={assets.length === 0 || !activeTargetTrackId}
              leftIcon={<Plus className="size-4" />}
              onClick={handlePlaceSelectedAsset}
            >
              Add Clip to Track
            </Button>
          </div>

          <Button
            size="sm"
            variant="ghost"
            data-testid="engine-add-track-button"
            leftIcon={<Plus className="size-4" />}
            onClick={onAddTrack}
          >
            Add Track
          </Button>
        </div>

        {/* Multi-Track Headers + Scrollable / Zoomable Visual Timeline */}
        <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr]">
          {/* Left column: Track Controls (Volume, Mute, Solo) */}
          <div className="border-b border-white/5 bg-ink-850/60 lg:border-r lg:border-b-0">
            <div className="flex h-9 items-center justify-between border-b border-white/5 px-4 text-[10px] font-semibold tracking-wider text-fg-subtle uppercase">
              <span>Tracks</span>
              <span>M / S / Vol / Pan</span>
            </div>
            {project.tracks.map((track, idx) => (
              <TrackControlRow
                key={track.id}
                track={track}
                index={idx}
                effectiveGain={effectiveGains.get(track.id) ?? 0}
                onVolumeChange={(v) => onTrackVolumeChange(track.id, v)}
                onPanChange={(p) => onTrackPanChange(track.id, p)}
                onMuteToggle={() => onTrackMuteToggle(track.id)}
                onSoloToggle={() => onTrackSoloToggle(track.id)}
              />
            ))}
          </div>

          {/* Right column: Horizontally Scrollable Time Ruler, Track Lanes, Waveform Clips & Playhead */}
          <div
            ref={scrollContainerRef}
            data-testid="timeline-scroll-container"
            className="relative overflow-x-auto bg-ink-900/85 select-none"
          >
            <div
              data-testid="timeline-canvas"
              style={{ width: `${timelineWidthPx}px` }}
              className="relative min-w-full"
            >
              {/* Horizontal Time Ruler (Click to seek) */}
              <div
                data-testid="timeline-ruler"
                onClick={handleRulerClick}
                title="Click anywhere on the time ruler to move the playhead"
                className="relative h-9 cursor-pointer border-b border-white/10 bg-ink-850/75"
              >
                {rulerTicks.map((sec) => {
                  const leftPx = sec * pxPerSec;
                  return (
                    <span
                      key={sec}
                      className="pointer-events-none absolute top-0 flex h-full flex-col justify-between font-mono text-[10px] text-fg-subtle"
                      style={{ left: `${leftPx}px` }}
                    >
                      <span className="pt-1 pl-1.5">{formatTimecode(sec)}</span>
                      <span className="h-2 w-px bg-white/25" />
                    </span>
                  );
                })}
                {beatGrid.showGrid &&
                  beatGridLines
                    .filter((l) => l.kind === 'bar')
                    .map((line) => (
                      <span
                        key={`ruler-bar-${line.barNumber}`}
                        data-testid="timeline-ruler-bar-marker"
                        className="pointer-events-none absolute bottom-0.5 font-mono text-[9px] font-semibold text-violet-300/80"
                        style={{ left: `${line.timeSec * pxPerSec + 3}px` }}
                      >
                        B{line.barNumber}
                      </span>
                    ))}
              </div>

              {/* Track Lanes */}
              <div className="relative">
                {/* M8.2 Visual Beat Grid Overlay (Bar / Beat / Subdivision lines adapted to zoom) */}
                {beatGrid.showGrid && beatGridLines.length > 0 && (
                  <div
                    data-testid="timeline-beat-grid-overlay"
                    data-bpm={beatGrid.bpm}
                    data-beats-per-bar={beatGrid.beatsPerBar}
                    className="pointer-events-none absolute inset-0 z-[5] overflow-hidden"
                    aria-hidden
                  >
                    {beatGridLines.map((line, i) => (
                      <div
                        key={`${line.kind}-${i}`}
                        data-grid-kind={line.kind}
                        style={{ left: `${line.timeSec * pxPerSec}px` }}
                        className={cn(
                          'absolute inset-y-0 w-px',
                          line.kind === 'bar'
                            ? 'bg-violet-300/30'
                            : line.kind === 'beat'
                              ? 'bg-white/10'
                              : 'bg-white/[0.04]',
                        )}
                      />
                    ))}
                  </div>
                )}
                {project.tracks.map((track) => {
                  const trackClips = clipsList.filter((c) => c.trackId === track.id);
                  const trackPairs = findTrackTransitionPairs(project, track.id).filter(
                    (p) => p.overlapDurationSec > 0.01,
                  );
                  const isAudible = (effectiveGains.get(track.id) ?? 0) > 0;
                  const isDropTarget = dragOverTrackId === track.id;

                  return (
                    <div
                      key={track.id}
                      ref={(el) => {
                        trackLaneRefs.current[track.id] = el;
                      }}
                      data-testid={`timeline-track-lane-${track.id}`}
                      data-track-name={track.name}
                      onClick={() => onSelectClip(null)}
                      onDragOver={(e) => handleTrackDragOver(e, track.id)}
                      onDragLeave={() => handleTrackDragLeave(track.id)}
                      onDrop={(e) => handleTrackDrop(e, track.id)}
                      className={cn(
                        'relative h-24 border-b border-white/5 transition-colors',
                        !isAudible && 'opacity-45',
                        isDropTarget && 'bg-cyan-400/10 ring-2 ring-cyan-300/50 ring-inset',
                      )}
                      style={{
                        backgroundImage:
                          'linear-gradient(90deg, rgb(255 255 255 / 0.035) 1px, transparent 1px)',
                        backgroundSize: `${pxPerSec}px 100%`,
                      }}
                    >
                      {trackClips.length === 0 && (
                        <div className="pointer-events-none flex h-full items-center px-4 text-xs text-fg-subtle">
                          Drag an audio file from the library onto {track.name}, or click "Add Clip to Track".
                        </div>
                      )}

                      {trackClips.map((clip) => {
                        const isSelected = clip.id === selectedClipId;
                        const clipLeftPx = clip.start * pxPerSec;
                        const clipWidthPx = Math.max(18, clip.duration * pxPerSec);
                        const asset = assetsById.get(clip.assetId);
                        const bounds = getClipSourceBounds(clip);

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

                        return (
                          <div
                            key={clip.id}
                            data-testid="timeline-clip-item"
                            data-clip-id={clip.id}
                            data-clip-name={clip.name}
                            data-clip-start={clip.start}
                            data-clip-offset={clip.offset}
                            data-clip-duration={clip.duration}
                            data-clip-fade-in={clip.fadeIn.duration}
                            data-clip-fade-out={clip.fadeOut.duration}
                            data-clip-fade-in-curve={clip.fadeIn.curve}
                            data-clip-fade-out-curve={clip.fadeOut.curve}
                            data-clip-selected={isSelected ? 'true' : 'false'}
                            onMouseDown={(e) => handleStartMoveGesture(e, clip)}
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectClip(clip.id);
                            }}
                            style={{
                              left: `${clipLeftPx}px`,
                              width: `${clipWidthPx}px`,
                              borderColor: isSelected ? '#22d3ee' : `${track.color}88`,
                              background: `linear-gradient(180deg, ${track.color}38, ${track.color}16)`,
                            }}
                            className={cn(
                              'group absolute inset-y-1.5 cursor-grab overflow-hidden rounded-xl border backdrop-blur-[1px] transition-shadow active:cursor-grabbing',
                              isSelected
                                ? 'z-20 ring-2 ring-cyan-300 shadow-[0_0_24px_-4px_rgb(34_211_238_/_0.65)]'
                                : 'z-10 hover:brightness-110',
                            )}
                          >
                            {/* Left Trim Handle */}
                            <div
                              role="slider"
                              aria-label={`Trim beginning of ${clip.name}`}
                              aria-valuemin={0}
                              aria-valuemax={bounds.sourceEnd}
                              aria-valuenow={bounds.sourceStart}
                              data-testid="clip-trim-handle-left"
                              title="Drag to trim clip beginning (sourceStart & timelineStart)"
                              onMouseDown={(e) => handleStartTrimLeftGesture(e, clip)}
                              className="absolute inset-y-0 left-0 z-30 flex w-2.5 cursor-ew-resize items-center justify-center bg-black/35 opacity-80 transition hover:w-3 hover:bg-cyan-400/80 hover:opacity-100"
                            >
                              <span className="h-6 w-0.5 rounded-full bg-white/80" />
                            </div>

                            {/* Right Trim Handle */}
                            <div
                              role="slider"
                              aria-label={`Trim ending of ${clip.name}`}
                              aria-valuemin={bounds.sourceStart}
                              aria-valuemax={asset?.durationSec ?? bounds.sourceEnd}
                              aria-valuenow={bounds.sourceEnd}
                              data-testid="clip-trim-handle-right"
                              title="Drag to trim clip ending (sourceEnd)"
                              onMouseDown={(e) => handleStartTrimRightGesture(e, clip)}
                              className="absolute inset-y-0 right-0 z-30 flex w-2.5 cursor-ew-resize items-center justify-center bg-black/35 opacity-80 transition hover:w-3 hover:bg-cyan-400/80 hover:opacity-100"
                            >
                              <span className="h-6 w-0.5 rounded-full bg-white/80" />
                            </div>

                            {/* Clip Header Metadata */}
                            <div className="relative z-20 flex items-center justify-between gap-1 px-3 pt-1">
                              <span className="truncate text-xs font-semibold text-white">
                                {clip.name}
                              </span>
                              <button
                                type="button"
                                aria-label={`Remove clip ${clip.name}`}
                                data-testid="timeline-clip-remove"
                                onMouseDown={(e) => e.stopPropagation()}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onRemoveClip(clip.id);
                                }}
                                className="rounded p-0.5 text-white/65 transition hover:bg-black/35 hover:text-rose-200"
                              >
                                <Trash2 className="size-3.5" />
                              </button>
                            </div>

                            <p className="relative z-20 truncate px-3 font-mono text-[10px] text-white/80">
                              @{clip.start.toFixed(2)}s · {clip.duration.toFixed(2)}s [
                              {bounds.sourceStart.toFixed(2)}s–{bounds.sourceEnd.toFixed(2)}s]
                              {isClipTempoStretched(clip)
                                ? ` · ${getClipTempoRatio(clip).toFixed(2)}× ${getClipPreservePitch(clip) ? 'Pitch' : 'Varispeed'}`
                                : ''}
                              {clip.fadeIn.duration > 0 ? ` · in ${clip.fadeIn.duration.toFixed(2)}s` : ''}
                              {clip.fadeOut.duration > 0 ? ` · out ${clip.fadeOut.duration.toFixed(2)}s` : ''}
                            </p>

                            {/* Real Trimmed Waveform Visualization */}
                            <div className="pointer-events-none absolute inset-x-2.5 top-9 bottom-1.5 z-10">
                              <ClipWaveform
                                peaks={asset?.peaks ?? [0.25, 0.6, 0.85, 0.5, 0.75, 0.35]}
                                assetDurationSec={asset?.durationSec ?? bounds.sourceEnd}
                                sourceStartSec={clip.offset}
                                clipDurationSec={Math.max(0.01, bounds.sourceEnd - bounds.sourceStart)}
                                color={track.color}
                              />
                            </div>

                            {/* True Curve-Shaped Fade-In / Fade-Out Envelope Overlays */}
                            {(fadePaths.fadeInLinePath || fadePaths.fadeOutLinePath) && (
                              <svg
                                data-testid="clip-fade-curve-svg"
                                className="pointer-events-none absolute inset-0 z-20 h-full w-full"
                                viewBox="0 0 100 100"
                                preserveAspectRatio="none"
                                aria-hidden
                              >
                                {fadePaths.fadeInShadePath && (
                                  <path
                                    d={fadePaths.fadeInShadePath}
                                    fill="rgb(11 13 23 / 0.55)"
                                  />
                                )}
                                {fadePaths.fadeInLinePath && (
                                  <path
                                    data-testid="clip-fade-in-path"
                                    d={fadePaths.fadeInLinePath}
                                    fill="none"
                                    stroke="#22d3ee"
                                    strokeWidth="1.75"
                                    vectorEffect="non-scaling-stroke"
                                  />
                                )}
                                {fadePaths.fadeOutShadePath && (
                                  <path
                                    d={fadePaths.fadeOutShadePath}
                                    fill="rgb(11 13 23 / 0.55)"
                                  />
                                )}
                                {fadePaths.fadeOutLinePath && (
                                  <path
                                    data-testid="clip-fade-out-path"
                                    d={fadePaths.fadeOutLinePath}
                                    fill="none"
                                    stroke="#a78bfa"
                                    strokeWidth="1.75"
                                    vectorEffect="non-scaling-stroke"
                                  />
                                )}
                              </svg>
                            )}
                          </div>
                        );
                      })}

                      {/* Overlapping / Crossfade Badges on Track Lane */}
                      {trackPairs.map((pair) => {
                        const overlapStart = pair.trailingClip.start;
                        const overlapWidth = pair.overlapDurationSec;
                        const leftPx = overlapStart * pxPerSec;
                        const widthPx = Math.max(24, overlapWidth * pxPerSec);
                        return (
                          <div
                            key={pair.id}
                            data-testid="timeline-crossfade-indicator"
                            style={{
                              left: `${leftPx}px`,
                              width: `${widthPx}px`,
                            }}
                            className="pointer-events-none absolute inset-y-2 z-30 flex items-center justify-center rounded-lg border border-dashed border-violet-300/60 bg-violet-500/15"
                          >
                            <button
                              type="button"
                              data-testid="timeline-crossfade-pill"
                              title={
                                pair.isCrossfaded
                                  ? `Equal-power crossfade (${pair.overlapDurationSec.toFixed(2)}s)`
                                  : `Click to apply equal-power crossfade over ${pair.overlapDurationSec.toFixed(2)}s overlap`
                              }
                              onClick={(e) => {
                                e.stopPropagation();
                                onApplyCrossfade(
                                  pair.leadingClip.id,
                                  pair.trailingClip.id,
                                  {
                                    durationSec: pair.overlapDurationSec,
                                    curve: 'equalPower',
                                    alignOverlap: false,
                                  },
                                );
                              }}
                              className="pointer-events-auto inline-flex items-center gap-1 rounded-full bg-ink-900/95 px-2 py-0.5 text-[10px] font-semibold text-violet-100 shadow ring-1 ring-violet-400/60 transition hover:bg-violet-500/30"
                            >
                              <Blend className="size-3 text-cyan-300" aria-hidden />
                              <span>
                                {pair.isCrossfaded
                                  ? `X-Fade ${pair.overlapDurationSec.toFixed(1)}s`
                                  : `Crossfade ${pair.overlapDurationSec.toFixed(1)}s`}
                              </span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  );
                })}

                {/* Live Synchronized Playhead */}
                <div
                  data-testid="engine-timeline-playhead"
                  className="pointer-events-none absolute inset-y-0 z-30 w-0.5 bg-cyan-300 shadow-[0_0_12px_2px_rgb(34_211_238_/_0.75)]"
                  style={{ left: `${playheadLeftPx}px` }}
                >
                  <span className="absolute -top-1.5 -left-[5px] block size-3 rotate-45 rounded-[2px] bg-cyan-300" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Clip Properties Inspector Panel */}
      <ClipPropertiesPanel
        clip={selectedClip}
        asset={selectedClipAsset}
        tracks={project.tracks}
        projectBpm={beatGrid.bpm}
        canSplit={canSplit}
        onApplyPatch={onApplyClipProperties}
        onUpdateClipTempo={onUpdateClipTempo}
        onAlignClipToBeat={onAlignClipToBeat}
        onSplitClip={onSplitSelectedClip}
        onDeleteClip={onRemoveClip}
      />

      {/* Modular Audio Effects Rack Panel (M5: EQ, Reverb, Delay) */}
      <EffectsPanel
        tracks={project.tracks}
        masterEffects={project.master.effects}
        onUpdateTrackEffects={onUpdateTrackEffects}
        onUpdateMasterEffects={onUpdateMasterEffects}
      />
    </div>
  );
}

interface TrackControlRowProps {
  track: ProjectTrack;
  index: number;
  effectiveGain: number;
  onVolumeChange: (volume: number) => void;
  onPanChange: (pan: number) => void;
  onMuteToggle: () => void;
  onSoloToggle: () => void;
}

function formatPanLabel(pan: number): string {
  if (Math.abs(pan) < 0.03) return 'C';
  const pct = Math.round(Math.abs(pan) * 100);
  return pan < 0 ? `L${pct}` : `R${pct}`;
}

function TrackControlRow({
  track,
  index,
  effectiveGain,
  onVolumeChange,
  onPanChange,
  onMuteToggle,
  onSoloToggle,
}: TrackControlRowProps) {
  return (
    <div
      data-testid={`track-control-row-${track.id}`}
      className="flex h-24 flex-col justify-center gap-1.5 border-b border-white/5 px-4"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className="h-4 w-1.5 shrink-0 rounded-full"
            style={{ backgroundColor: track.color }}
            aria-hidden
          />
          <span className="truncate text-xs font-semibold text-fg">
            {index + 1}. {track.name}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label={`Mute ${track.name}`}
            aria-pressed={track.mute}
            data-testid={`track-mute-${track.id}`}
            onClick={onMuteToggle}
            className={cn(
              'flex size-6 items-center justify-center rounded-md text-[11px] font-bold transition',
              track.mute
                ? 'bg-amber-400 text-ink-950 shadow'
                : 'bg-white/[0.06] text-fg-muted hover:bg-white/[0.12] hover:text-fg',
            )}
          >
            M
          </button>
          <button
            type="button"
            aria-label={`Solo ${track.name}`}
            aria-pressed={track.solo}
            data-testid={`track-solo-${track.id}`}
            onClick={onSoloToggle}
            className={cn(
              'flex size-6 items-center justify-center rounded-md text-[11px] font-bold transition',
              track.solo
                ? 'bg-cyan-400 text-ink-950 shadow'
                : 'bg-white/[0.06] text-fg-muted hover:bg-white/[0.12] hover:text-fg',
            )}
          >
            S
          </button>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <Volume2
          className={cn('size-3.5 shrink-0', effectiveGain === 0 ? 'text-fg-subtle' : 'text-violet-300')}
          aria-hidden
        />
        <input
          type="range"
          aria-label={`${track.name} volume`}
          data-testid={`track-volume-${track.id}`}
          min={0}
          max={1.5}
          step={0.01}
          value={track.volume}
          onChange={(e) => onVolumeChange(Number(e.target.value))}
          className="h-1.5 flex-1 cursor-pointer accent-violet-400"
        />
        <span className="w-12 text-right font-mono text-[10px] text-fg-subtle">
          {effectiveGain === 0 ? 'Muted' : formatGainDb(track.volume)}
        </span>
      </div>

      <div className="flex items-center gap-2">
        <span className="w-3.5 shrink-0 text-center font-mono text-[9px] font-semibold text-cyan-300/80">
          P
        </span>
        <input
          type="range"
          aria-label={`${track.name} pan`}
          data-testid={`track-pan-${track.id}`}
          min={-1}
          max={1}
          step={0.05}
          value={track.pan}
          onDoubleClick={() => onPanChange(0)}
          title="Stereo Pan (-100% Left to +100% Right, double-click to center)"
          onChange={(e) => onPanChange(Number(e.target.value))}
          className="h-1 flex-1 cursor-pointer accent-cyan-300"
        />
        <span
          data-testid={`track-pan-value-${track.id}`}
          className="w-12 text-right font-mono text-[10px] text-fg-subtle"
        >
          {formatPanLabel(track.pan)}
        </span>
      </div>
    </div>
  );
}
