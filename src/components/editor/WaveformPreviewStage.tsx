import { useCallback, useEffect, useRef, useState } from 'react';
import WaveSurfer from 'wavesurfer.js';
import {
  AudioWaveform,
  Pause,
  Play,
  RotateCcw,
  Square,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { AudioAssetRecord } from '@/types/project';
import { claimPlayback, releasePlayback } from '@/audio-engine/playbackCoordinator';
import { Button } from '@/components/common/Button';
import { Badge } from '@/components/common/Badge';
import { IconButton } from '@/components/common/IconButton';
import { formatBytes, formatDuration, formatTimecode } from '@/lib/format';

interface WaveformPreviewStageProps {
  asset: AudioAssetRecord | null;
  /** Changing this token forces playback to start immediately when the user clicks Play on a library item. */
  autoPlayToken?: number;
  onPlaybackChange?: (playing: boolean, currentTimeSec: number) => void;
}

const MIN_ZOOM_PX_PER_SEC = 0;
const MAX_ZOOM_PX_PER_SEC = 200;
const ZOOM_STEP = 25;

/**
 * Main Waveform Preview Stage & Basic Transport Controls (Milestone M2).
 *
 * Uses WaveSurfer.js with the real audio `Blob` and precomputed real `peaks`:
 * - Creates a single Object URL for the currently active `asset.blob` and
 *   always revokes it on asset change or unmount so browser memory is never leaked.
 * - Ensures only one preview plays at a time.
 * - Supports Play, Pause, Stop, Seek (clicking waveform or dragging the seek bar),
 *   Zooming in/out, Volume/Mute, and live current time / total duration display.
 */
export function WaveformPreviewStage({
  asset,
  autoPlayToken = 0,
  onPlaybackChange,
}: WaveformPreviewStageProps) {
  const waveformContainerRef = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WaveSurfer | null>(null);
  const onPlaybackChangeRef = useRef(onPlaybackChange);
  onPlaybackChangeRef.current = onPlaybackChange;

  const [isReady, setIsReady] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(asset?.durationSec ?? 0);
  const [zoomPxPerSec, setZoomPxPerSec] = useState<number>(MIN_ZOOM_PX_PER_SEC);
  const [volume, setVolume] = useState(0.9);
  const [muted, setMuted] = useState(false);
  const [waveError, setWaveError] = useState<string | null>(null);

  // Mount / recreate WaveSurfer when the selected asset changes
  useEffect(() => {
    const container = waveformContainerRef.current;
    setIsReady(false);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(asset?.durationSec ?? 0);
    setZoomPxPerSec(MIN_ZOOM_PX_PER_SEC);
    setWaveError(null);

    if (!container || !asset) {
      return;
    }

    let objectUrl: string | null = null;
    if (asset.blob) {
      objectUrl = URL.createObjectURL(asset.blob);
    }

    const ws = WaveSurfer.create({
      container,
      height: 168,
      waveColor: '#8b5cf6',
      progressColor: '#22d3ee',
      cursorColor: '#f8fafc',
      cursorWidth: 2,
      barWidth: 2,
      barGap: 1.5,
      barRadius: 2,
      normalize: true,
      interact: true,
      dragToSeek: true,
      url: objectUrl ?? undefined,
      peaks: asset.peaks && asset.peaks.length > 0 ? [asset.peaks] : undefined,
      duration: asset.durationSec,
    });

    wsRef.current = ws;

    const handleReady = () => {
      setIsReady(true);
      const dur = ws.getDuration() || asset.durationSec;
      setDuration(dur);
    };

    const handlePlay = () => {
      claimPlayback({
        id: 'wavesurfer-preview',
        pause: () => {
          try {
            ws.pause();
          } catch {
            /* ignore */
          }
        },
      });
      setIsPlaying(true);
      onPlaybackChangeRef.current?.(true, ws.getCurrentTime());
    };

    const handlePause = () => {
      releasePlayback('wavesurfer-preview');
      setIsPlaying(false);
      onPlaybackChangeRef.current?.(false, ws.getCurrentTime());
    };

    const handleFinish = () => {
      releasePlayback('wavesurfer-preview');
      setIsPlaying(false);
      const dur = ws.getDuration() || asset.durationSec;
      setCurrentTime(dur);
      onPlaybackChangeRef.current?.(false, dur);
    };

    const handleTimeUpdate = (time: number) => {
      setCurrentTime(time);
      onPlaybackChangeRef.current?.(ws.isPlaying(), time);
    };

    const handleError = (err: Error) => {
      setWaveError(err.message || 'Could not load audio preview.');
    };

    ws.on('ready', handleReady);
    ws.on('play', handlePlay);
    ws.on('pause', handlePause);
    ws.on('finish', handleFinish);
    ws.on('timeupdate', handleTimeUpdate);
    ws.on('seeking', handleTimeUpdate);
    ws.on('error', handleError);

    return () => {
      releasePlayback('wavesurfer-preview');
      wsRef.current = null;
      onPlaybackChangeRef.current?.(false, 0);
      try {
        ws.destroy();
      } catch {
        // Ignore destroy errors
      }
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [asset]);

  // Apply volume & mute changes to WaveSurfer instance
  useEffect(() => {
    const ws = wsRef.current;
    if (!ws) return;
    try {
      ws.setVolume(muted ? 0 : volume);
    } catch {
      // Ignore before ready
    }
  }, [volume, muted, isReady]);

  // Trigger autoplay when requested by a library item's Play button
  useEffect(() => {
    if (!autoPlayToken || !isReady) return;
    const ws = wsRef.current;
    if (!ws) return;
    void ws.play().catch(() => {
      // Ignore autoplay errors
    });
  }, [autoPlayToken, isReady]);

  const handleTogglePlay = useCallback(() => {
    const ws = wsRef.current;
    if (!ws) return;
    void ws.playPause().catch(() => {
      // Ignore play error
    });
  }, []);

  const handleStop = useCallback(() => {
    const ws = wsRef.current;
    if (!ws) return;
    try {
      ws.stop();
      setIsPlaying(false);
      setCurrentTime(0);
      onPlaybackChangeRef.current?.(false, 0);
    } catch {
      // Ignore stop error
    }
  }, []);

  const handleSeekSlider = useCallback(
    (newTimeSec: number) => {
      const ws = wsRef.current;
      const clamped = Math.max(0, Math.min(duration || 0, newTimeSec));
      setCurrentTime(clamped);
      if (ws && duration > 0) {
        try {
          ws.setTime(clamped);
          onPlaybackChangeRef.current?.(ws.isPlaying(), clamped);
        } catch {
          // Ignore seek before ready
        }
      }
    },
    [duration],
  );

  const applyZoom = useCallback((nextZoom: number) => {
    const clamped = Math.max(MIN_ZOOM_PX_PER_SEC, Math.min(MAX_ZOOM_PX_PER_SEC, nextZoom));
    setZoomPxPerSec(clamped);
    const ws = wsRef.current;
    if (ws) {
      try {
        ws.zoom(clamped);
      } catch {
        // Ignore zoom error before ready
      }
    }
  }, []);

  if (!asset) {
    return (
      <div
        data-testid="waveform-preview-empty"
        className="panel flex min-h-[340px] flex-col items-center justify-center p-8 text-center"
      >
        <div className="flex size-14 items-center justify-center rounded-2xl bg-violet-500/15 text-violet-300 ring-1 ring-white/10">
          <AudioWaveform className="size-7" aria-hidden />
        </div>
        <h2 className="mt-4 font-display text-lg font-semibold text-fg">
          No audio selected for preview
        </h2>
        <p className="mt-1.5 max-w-md text-sm text-fg-muted">
          Upload an MP3 or WAV file — or select a track from the Audio Library on the left — to inspect its real waveform and preview playback.
        </p>
      </div>
    );
  }

  return (
    <div data-testid="waveform-preview-stage" className="panel flex flex-col overflow-hidden">
      {/* Header: Active file details & Zoom controls */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/5 bg-ink-850/70 px-5 py-4">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2.5">
            <Badge tone={asset.format === 'WAV' ? 'cyan' : 'violet'}>{asset.format}</Badge>
            <h2
              data-testid="preview-asset-name"
              className="truncate font-display text-base font-semibold text-fg"
              title={asset.fileName}
            >
              {asset.fileName}
            </h2>
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-subtle">
            <span>{formatDuration(duration)}</span>
            <span>·</span>
            <span>{formatBytes(asset.byteSize)}</span>
            <span>·</span>
            <span>{(asset.sampleRate / 1000).toFixed(1)} kHz</span>
            <span>·</span>
            <span>{asset.channels === 1 ? 'Mono (1 ch)' : `Stereo (${asset.channels} ch)`}</span>
          </p>
        </div>

        {/* Zoom controls */}
        <div className="flex items-center gap-2 rounded-xl bg-ink-900/70 px-3 py-1.5 ring-1 ring-white/5">
          <IconButton
            size="sm"
            label="Zoom out waveform"
            icon={<ZoomOut className="size-4" />}
            disabled={!isReady || zoomPxPerSec <= MIN_ZOOM_PX_PER_SEC}
            onClick={() => applyZoom(zoomPxPerSec - ZOOM_STEP)}
          />
          <label className="flex items-center gap-2 text-xs text-fg-muted">
            <span className="sr-only">Waveform zoom</span>
            <input
              type="range"
              aria-label="Waveform zoom"
              min={MIN_ZOOM_PX_PER_SEC}
              max={MAX_ZOOM_PX_PER_SEC}
              step={5}
              value={zoomPxPerSec}
              disabled={!isReady}
              onChange={(e) => applyZoom(Number(e.target.value))}
              className="h-1.5 w-24 cursor-pointer accent-violet-400"
            />
          </label>
          <IconButton
            size="sm"
            label="Zoom in waveform"
            icon={<ZoomIn className="size-4" />}
            disabled={!isReady || zoomPxPerSec >= MAX_ZOOM_PX_PER_SEC}
            onClick={() => applyZoom(zoomPxPerSec + ZOOM_STEP)}
          />
          {zoomPxPerSec > 0 && (
            <button
              type="button"
              onClick={() => applyZoom(MIN_ZOOM_PX_PER_SEC)}
              className="ml-1 text-[11px] font-medium text-cyan-300 hover:underline"
            >
              Fit
            </button>
          )}
        </div>
      </div>

      {/* Waveform Canvas Stage */}
      <div className="relative bg-ink-900/75 px-5 py-6">
        <div
          className="pointer-events-none absolute inset-0 opacity-40"
          style={{
            backgroundImage:
              'linear-gradient(90deg, rgb(255 255 255 / 0.04) 1px, transparent 1px), linear-gradient(rgb(255 255 255 / 0.03) 1px, transparent 1px)',
            backgroundSize: '48px 42px',
          }}
          aria-hidden
        />
        {/* Center zero-crossing reference line */}
        <div
          className="pointer-events-none absolute inset-x-5 top-1/2 h-px -translate-y-1/2 bg-white/10"
          aria-hidden
        />

        <div
          ref={waveformContainerRef}
          data-testid="wavesurfer-container"
          className="relative z-10 min-h-[168px] w-full cursor-pointer overflow-x-auto"
        />

        {waveError && (
          <p role="alert" className="mt-3 text-xs text-rose-300">
            {waveError}
          </p>
        )}
      </div>

      {/* Transport & Seek Bar */}
      <div className="flex flex-col gap-3 border-t border-white/5 bg-ink-850/90 px-5 py-4">
        {/* Precision seek slider */}
        <div className="flex items-center gap-3">
          <span
            data-testid="preview-current-time"
            className="w-16 font-mono text-xs font-medium text-cyan-200"
          >
            {formatTimecode(currentTime)}
          </span>
          <input
            type="range"
            aria-label="Seek audio position"
            data-testid="preview-seek-slider"
            min={0}
            max={Math.max(0.01, duration)}
            step={0.05}
            value={Math.min(currentTime, Math.max(0.01, duration))}
            onChange={(e) => handleSeekSlider(Number(e.target.value))}
            className="h-1.5 flex-1 cursor-pointer accent-cyan-300"
          />
          <span
            data-testid="preview-total-duration"
            className="w-16 text-right font-mono text-xs text-fg-muted"
          >
            {formatTimecode(duration)}
          </span>
        </div>

        {/* Transport buttons & volume */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="primary"
              data-testid="transport-play-pause"
              disabled={!isReady}
              onClick={handleTogglePlay}
              leftIcon={
                isPlaying ? (
                  <Pause className="size-4 fill-current" />
                ) : (
                  <Play className="size-4 fill-current" />
                )
              }
            >
              {isPlaying ? 'Pause' : 'Play'}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              data-testid="transport-stop"
              disabled={!isReady || (currentTime === 0 && !isPlaying)}
              onClick={handleStop}
              leftIcon={<Square className="size-3.5 fill-current" />}
            >
              Stop
            </Button>
            <IconButton
              size="sm"
              label="Restart from beginning"
              icon={<RotateCcw className="size-4" />}
              disabled={!isReady || currentTime === 0}
              onClick={() => handleSeekSlider(0)}
            />
          </div>

          {/* Volume control */}
          <div className="flex items-center gap-2">
            <IconButton
              size="sm"
              label={muted ? 'Unmute preview' : 'Mute preview'}
              icon={muted || volume === 0 ? <VolumeX className="size-4 text-amber-300" /> : <Volume2 className="size-4" />}
              onClick={() => setMuted((m) => !m)}
            />
            <input
              type="range"
              aria-label="Preview volume"
              min={0}
              max={1}
              step={0.02}
              value={muted ? 0 : volume}
              onChange={(e) => {
                setMuted(false);
                setVolume(Number(e.target.value));
              }}
              className="h-1.5 w-24 cursor-pointer accent-violet-400"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
