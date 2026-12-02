import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileAudio,
  Info,
  Loader2,
  X,
} from 'lucide-react';
import type { ProjectRecord } from '@/types/project';
import { computeTimelineDuration } from '@/audio-engine/mixMath';
import {
  computeEffectTailSec,
  exportProjectMix,
  loadExportPreferences,
  MP3_ENCODER_LICENSE_NOTICE,
  normalizeExportFileName,
  saveExportPreferences,
  type ExportChannelCount,
  type ExportFormat,
  type ExportProgress,
  type ExportSampleRate,
  type Mp3BitrateKbps,
  type WavBitDepth,
} from '@/audio-engine/export';
import { audioAssetService } from '@/db/audioAssetService';
import { Button } from '@/components/common/Button';
import { Badge } from '@/components/common/Badge';
import { formatBytes, formatDuration, formatTimecode } from '@/lib/format';
import { cn } from '@/lib/cn';

interface ExportPanelProps {
  project: ProjectRecord;
  /** Simplified beginner-friendly layout used in Simple Mode (hides sample rate / bit depth / channel clutter while keeping WAV & MP3 export). */
  simplified?: boolean;
  /** Optional callback to import the exported audio file back into the project library for immediate verification. */
  onReimportExportedFile?: (file: File) => void;
}

interface CompletedDownload {
  url: string;
  blob: Blob;
  fileName: string;
  mimeType: string;
  format: ExportFormat;
  durationSec: number;
  byteSize: number;
  sampleRate: ExportSampleRate;
  channels: ExportChannelCount;
}

/**
 * Audio Rendering & Export Panel (Milestone M6).
 *
 * Features:
 * - Format selection: WAV (Lossless PCM) or MP3 (Compressed)
 * - Conditional format settings:
 *   - WAV: Bit Depth (`16-bit` or `24-bit`)
 *   - MP3: Bitrate (`128`, `192`, `256`, or `320 kbps`) + LGPL-3.0 third-party license notice
 * - Sample Rate selection (`44.1 kHz` or `48 kHz`) and Channel Configuration (`Stereo` or `Mono`)
 * - Output Filename input and Estimated Mix Duration (including active effect tail)
 * - Export button (prevents duplicate concurrent exports), live Progress Bar, and Cancel button
 * - Automatic browser file download + persistent Download Link, inline audio preview player,
 *   and "Re-import into Library" verification button
 * - Always revokes generated Object URLs on replacement or unmount
 */
export function ExportPanel({
  project,
  simplified = false,
  onReimportExportedFile,
}: ExportPanelProps) {
  const initialPrefs = useRef(loadExportPreferences(project.sampleRate));

  const [format, setFormat] = useState<ExportFormat>(initialPrefs.current.format);
  const [sampleRate, setSampleRate] = useState<ExportSampleRate>(
    initialPrefs.current.sampleRate,
  );
  const [wavBitDepth, setWavBitDepth] = useState<WavBitDepth>(
    initialPrefs.current.wavBitDepth,
  );
  const [mp3BitrateKbps, setMp3BitrateKbps] = useState<Mp3BitrateKbps>(
    initialPrefs.current.mp3BitrateKbps,
  );
  const [channels, setChannels] = useState<ExportChannelCount>(
    initialPrefs.current.channels,
  );
  const [fileName, setFileName] = useState<string>(project.name);

  const [isExporting, setIsExporting] = useState(false);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [completedDownload, setCompletedDownload] = useState<CompletedDownload | null>(
    null,
  );

  const abortControllerRef = useRef<AbortController | null>(null);
  const objectUrlRef = useRef<string | null>(null);

  const revokeCurrentUrl = () => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
  };

  // Cleanup any in-flight export or object URL when unmounting
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      revokeCurrentUrl();
    };
  }, []);

  // Persist user export preferences in localStorage
  useEffect(() => {
    saveExportPreferences({
      format,
      sampleRate,
      wavBitDepth,
      mp3BitrateKbps,
      channels,
    });
  }, [format, sampleRate, wavBitDepth, mp3BitrateKbps, channels]);

  const clips = Object.values(project.clips).filter((c) => c.duration > 0);
  const clipDurationSec = computeTimelineDuration(clips);
  const effectTailSec = clips.length > 0 ? computeEffectTailSec(project) : 0;
  const estimatedDurationSec = clipDurationSec + effectTailSec;
  const resolvedFileName = normalizeExportFileName(fileName || project.name, format);

  const handleStartExport = async () => {
    if (isExporting) return;
    if (clips.length === 0) {
      setExportError(
        'Cannot export an empty timeline. Add at least one audio clip to a track first.',
      );
      return;
    }

    setExportError(null);
    revokeCurrentUrl();
    setCompletedDownload(null);
    setIsExporting(true);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const result = await exportProjectMix(
        project,
        {
          format,
          sampleRate,
          wavBitDepth,
          mp3BitrateKbps,
          channels,
          fileName: fileName || project.name,
        },
        {
          loadAssetBlob: async (assetId) => {
            const asset = await audioAssetService.getAsset(assetId);
            return asset?.blob ?? null;
          },
          signal: controller.signal,
          onProgress: (p) => setProgress(p),
        },
      );

      const url = URL.createObjectURL(result.blob);
      objectUrlRef.current = url;

      const downloadInfo: CompletedDownload = {
        url,
        blob: result.blob,
        fileName: result.fileName,
        mimeType: result.mimeType,
        format: result.format,
        durationSec: result.durationSec,
        byteSize: result.byteSize,
        sampleRate: result.sampleRate,
        channels: result.channels,
      };
      setCompletedDownload(downloadInfo);

      // Trigger automatic browser file download
      try {
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = result.fileName;
        anchor.style.display = 'none';
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
      } catch {
        // Explicit download link is also rendered below
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setProgress({
          stage: 'cancelled',
          fraction: 0,
          message: 'Export cancelled.',
        });
      } else {
        const msg =
          err instanceof Error ? err.message : 'An unexpected error occurred during export.';
        setExportError(msg);
        setProgress({
          stage: 'error',
          fraction: 0,
          message: msg,
        });
      }
    } finally {
      abortControllerRef.current = null;
      setIsExporting(false);
    }
  };

  const handleCancelExport = () => {
    abortControllerRef.current?.abort();
  };

  return (
    <section
      aria-label="Export Final Mix"
      data-testid="export-panel"
      className="panel overflow-hidden"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/5 bg-ink-850/80 px-5 py-4">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-cyan-400/15 text-cyan-200 ring-1 ring-cyan-300/25">
            <Download className="size-5" aria-hidden />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="font-display text-base font-semibold text-fg">
                Export Final Mix
              </h3>
              <Badge tone="cyan" data-testid="export-estimated-duration">
                Est. Duration: {formatTimecode(estimatedDurationSec)} (
                {formatDuration(estimatedDurationSec)})
              </Badge>
            </div>
            <p className="mt-0.5 text-xs text-fg-subtle">
              Offline multi-track rendering with all volume, fades, crossfades, EQ, reverb & delay
              {effectTailSec > 0 ? ` (+${effectTailSec.toFixed(1)}s effect tail)` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {isExporting ? (
            <Button
              size="sm"
              variant="danger"
              data-testid="export-cancel-button"
              leftIcon={<X className="size-4" />}
              onClick={handleCancelExport}
            >
              Cancel Export
            </Button>
          ) : (
            <Button
              size="sm"
              variant="primary"
              data-testid="export-start-button"
              disabled={clips.length === 0 || isExporting}
              leftIcon={<Download className="size-4" />}
              onClick={() => void handleStartExport()}
            >
              Export {format.toUpperCase()}
            </Button>
          )}
        </div>
      </div>

      {/* Export Configuration Controls */}
      <div className="p-5">
        <div
          className={cn(
            'grid gap-4 sm:grid-cols-2',
            simplified ? 'lg:grid-cols-2' : 'lg:grid-cols-5',
          )}
        >
          {/* 1. Export Format (WAV / MP3) */}
          <div>
            <span className="block text-xs font-medium text-fg-muted">
              Export Format
            </span>
            <div
              role="group"
              aria-label="Export format"
              className="mt-1 grid grid-cols-2 gap-1.5 rounded-xl bg-ink-900/80 p-1 ring-1 ring-white/10"
            >
              {(['wav', 'mp3'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  data-testid={`export-format-${fmt}`}
                  aria-pressed={format === fmt}
                  disabled={isExporting}
                  onClick={() => setFormat(fmt)}
                  className={cn(
                    'rounded-lg py-1.5 text-xs font-semibold uppercase transition',
                    format === fmt
                      ? 'bg-brand-gradient text-white shadow'
                      : 'text-fg-muted hover:text-fg',
                  )}
                >
                  {fmt === 'wav' && simplified ? 'WAV (Best Quality)' : fmt === 'mp3' && simplified ? 'MP3 (Smaller File)' : fmt}
                </button>
              ))}
            </div>
          </div>

          {/* 2. Conditional Format Quality Control: WAV Bit Depth OR MP3 Bitrate (Studio Mode) */}
          {!simplified &&
            (format === 'wav' ? (
              <label className="block" data-testid="export-wav-bitdepth-group">
                <span className="block text-xs font-medium text-fg-muted">
                  WAV Bit Depth
                </span>
                <select
                  aria-label="WAV bit depth"
                  data-testid="export-wav-bitdepth-select"
                  disabled={isExporting}
                  value={wavBitDepth}
                  onChange={(e) => setWavBitDepth(Number(e.target.value) as WavBitDepth)}
                  className="mt-1 h-9 w-full rounded-xl border border-white/10 bg-ink-900/80 px-3 text-xs text-fg outline-none focus:border-violet-400"
                >
                  <option value={16}>16-bit PCM (Standard CD Quality)</option>
                  <option value={24}>24-bit PCM (Studio High Resolution)</option>
                </select>
              </label>
            ) : (
              <label className="block" data-testid="export-mp3-bitrate-group">
                <span className="block text-xs font-medium text-fg-muted">
                  MP3 Bitrate
                </span>
                <select
                  aria-label="MP3 bitrate"
                  data-testid="export-mp3-bitrate-select"
                  disabled={isExporting}
                  value={mp3BitrateKbps}
                  onChange={(e) =>
                    setMp3BitrateKbps(Number(e.target.value) as Mp3BitrateKbps)
                  }
                  className="mt-1 h-9 w-full rounded-xl border border-white/10 bg-ink-900/80 px-3 text-xs text-fg outline-none focus:border-violet-400"
                >
                  <option value={128}>128 kbps (Compact)</option>
                  <option value={192}>192 kbps (Balanced)</option>
                  <option value={256}>256 kbps (High Quality)</option>
                  <option value={320}>320 kbps (Maximum Quality)</option>
                </select>
              </label>
            ))}

          {/* 3. Sample Rate (Studio Mode) */}
          {!simplified && (
            <label className="block">
              <span className="block text-xs font-medium text-fg-muted">
                Sample Rate
              </span>
              <select
                aria-label="Export sample rate"
                data-testid="export-samplerate-select"
                disabled={isExporting}
                value={sampleRate}
                onChange={(e) =>
                  setSampleRate(Number(e.target.value) as ExportSampleRate)
                }
                className="mt-1 h-9 w-full rounded-xl border border-white/10 bg-ink-900/80 px-3 font-mono text-xs text-fg outline-none focus:border-violet-400"
              >
                <option value={44100}>44.1 kHz (44100 Hz)</option>
                <option value={48000}>48.0 kHz (48000 Hz)</option>
              </select>
            </label>
          )}

          {/* 4. Channels (Studio Mode) */}
          {!simplified && (
            <label className="block">
              <span className="block text-xs font-medium text-fg-muted">
                Channels
              </span>
              <select
                aria-label="Export channels"
                data-testid="export-channels-select"
                disabled={isExporting}
                value={channels}
                onChange={(e) =>
                  setChannels(Number(e.target.value) as ExportChannelCount)
                }
                className="mt-1 h-9 w-full rounded-xl border border-white/10 bg-ink-900/80 px-3 text-xs text-fg outline-none focus:border-violet-400"
              >
                <option value={2}>Stereo (2 Channels)</option>
                <option value={1}>Mono (1 Channel)</option>
              </select>
            </label>
          )}

          {/* 5. Output Filename */}
          <label className="block">
            <span className="flex items-center justify-between text-xs font-medium text-fg-muted">
              <span>Output Filename</span>
              <span className="font-mono text-[10px] text-cyan-200">
                .{format}
              </span>
            </span>
            <input
              type="text"
              aria-label="Export output filename"
              data-testid="export-filename-input"
              disabled={isExporting}
              value={fileName}
              placeholder={project.name}
              onChange={(e) => setFileName(e.target.value)}
              className="mt-1 h-9 w-full rounded-xl border border-white/10 bg-ink-900/80 px-3 text-xs text-fg outline-none focus:border-violet-400"
            />
          </label>
        </div>

        {/* Third-party licensing notice for MP3 encoder */}
        {format === 'mp3' && (
          <p
            data-testid="export-mp3-license-notice"
            className="mt-3 flex items-center gap-1.5 text-[11px] text-fg-subtle"
          >
            <Info className="size-3.5 shrink-0 text-cyan-300" aria-hidden />
            <span>{MP3_ENCODER_LICENSE_NOTICE}</span>
          </p>
        )}

        {/* Active Export Progress Bar */}
        {isExporting && progress && (
          <div
            role="status"
            aria-live="polite"
            data-testid="export-progress-box"
            className="mt-4 rounded-xl border border-cyan-400/25 bg-cyan-400/10 p-4"
          >
            <div className="flex items-center justify-between text-xs font-medium text-cyan-100">
              <span className="inline-flex items-center gap-2">
                <Loader2 className="size-4 animate-spin text-cyan-300" aria-hidden />
                <span data-testid="export-progress-message">{progress.message}</span>
              </span>
              <span data-testid="export-progress-percent" className="font-mono">
                {Math.round(progress.fraction * 100)}%
              </span>
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-ink-950/80">
              <div
                className="h-full rounded-full bg-brand-gradient transition-all duration-150"
                style={{ width: `${Math.round(progress.fraction * 100)}%` }}
              />
            </div>
          </div>
        )}

        {/* Cancelled Notice */}
        {!isExporting && progress?.stage === 'cancelled' && (
          <p
            role="status"
            data-testid="export-cancelled-notice"
            className="mt-4 rounded-xl border border-amber-300/25 bg-amber-400/10 px-4 py-2.5 text-xs text-amber-100"
          >
            Export was cancelled. No project data or audio files were changed.
          </p>
        )}

        {/* Error Notice */}
        {exportError && (
          <div
            role="alert"
            data-testid="export-error-alert"
            className="mt-4 flex items-center gap-2.5 rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
          >
            <AlertCircle className="size-4 shrink-0 text-rose-300" aria-hidden />
            <span>{exportError}</span>
          </div>
        )}

        {/* Completed Export Result Card with Download Link, Audio Player & Re-import Verification */}
        {completedDownload && !isExporting && (
          <div
            data-testid="export-success-card"
            className="mt-4 flex flex-col gap-3 rounded-2xl border border-emerald-400/30 bg-emerald-500/10 p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="size-5 shrink-0 text-emerald-400" aria-hidden />
                <div>
                  <p className="text-sm font-semibold text-emerald-100">
                    Mix exported as{' '}
                    <span data-testid="export-result-filename" className="font-mono">
                      {completedDownload.fileName}
                    </span>
                  </p>
                  <p
                    data-testid="export-result-meta"
                    className="mt-0.5 text-xs text-emerald-200/80"
                  >
                    {completedDownload.format.toUpperCase()} ·{' '}
                    {formatBytes(completedDownload.byteSize)} ·{' '}
                    {formatTimecode(completedDownload.durationSec)} ·{' '}
                    {(completedDownload.sampleRate / 1000).toFixed(1)} kHz ·{' '}
                    {completedDownload.channels === 2 ? 'Stereo' : 'Mono'}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={completedDownload.url}
                  download={completedDownload.fileName}
                  data-testid="export-download-link"
                  className="inline-flex h-9 items-center gap-2 rounded-xl bg-brand-gradient px-4 text-xs font-semibold text-white shadow transition hover:brightness-110"
                >
                  <Download className="size-3.5" aria-hidden />
                  Download {completedDownload.fileName}
                </a>

                {onReimportExportedFile && (
                  <Button
                    size="sm"
                    variant="secondary"
                    data-testid="export-reimport-button"
                    leftIcon={<FileAudio className="size-3.5" />}
                    onClick={() => {
                      const exportedFile = new File(
                        [completedDownload.blob],
                        completedDownload.fileName,
                        { type: completedDownload.mimeType },
                      );
                      onReimportExportedFile(exportedFile);
                    }}
                  >
                    Re-import into Library
                  </Button>
                )}
              </div>
            </div>

            {/* Built-in HTML5 Audio Player for immediate browser playback verification */}
            <audio
              controls
              src={completedDownload.url}
              data-testid="export-audio-player"
              className="h-9 w-full rounded-lg"
            />
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/5 pt-3 text-xs text-fg-subtle">
          <span>
            Output file:{' '}
            <strong className="font-mono text-fg-muted">{resolvedFileName}</strong>
          </span>
          <span>
            {clips.length === 0
              ? 'Add at least one clip to the timeline to enable export.'
              : 'Ready to render in your browser.'}
          </span>
        </div>
      </div>
    </section>
  );
}
