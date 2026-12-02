import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import {
  AlertCircle,
  FileAudio,
  GripVertical,
  Loader2,
  Music,
  Pause,
  Play,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { AudioAssetRecord } from '@/types/project';
import { Button } from '@/components/common/Button';
import { Badge } from '@/components/common/Badge';
import { IconButton } from '@/components/common/IconButton';
import { LibraryWaveform } from './LibraryWaveform';
import { AssetBpmBadgeEditor } from './AssetBpmBadgeEditor';
import { MIXORA_ASSET_DRAG_MIME } from '@/lib/timelineEditing';
import { formatBytes, formatDuration, pluralize } from '@/lib/format';
import { cn } from '@/lib/cn';

export interface ImportAlertItem {
  id: string;
  fileName: string;
  message: string;
  tone: 'error' | 'warning';
}

interface AudioLibraryPanelProps {
  assets: AudioAssetRecord[];
  selectedAssetId: string | null;
  playingAssetId: string | null;
  playProgressFraction: number;
  isImporting: boolean;
  importProgressText: string | null;
  alerts: ImportAlertItem[];
  onDismissAlert: (id: string) => void;
  onClearAlerts: () => void;
  onImportFiles: (files: FileList | File[]) => void;
  onSelectAsset: (asset: AudioAssetRecord) => void;
  onTogglePlayAsset: (asset: AudioAssetRecord) => void;
  onRemoveAsset: (asset: AudioAssetRecord) => void;
  /** Quick action to add an audio asset onto the timeline. */
  onQuickAddAssetToTimeline?: (asset: AudioAssetRecord) => void;
  /** Callback to persist a manual BPM override (or reset with null) in IndexedDB. */
  onUpdateAssetBpm?: (asset: AudioAssetRecord, manualBpm: number | null) => Promise<void> | void;
}

/**
 * Audio Library Panel (Milestones M2–M4).
 *
 * - Supports multi-file upload via file picker and drag-and-drop (MP3 and WAV).
 * - Displays each imported audio file's name, duration, file size, format badge,
 *   real WaveSurfer waveform thumbnail, Preview/Play button, and Remove button.
 * - Allows dragging any library item directly into a timeline track lane to
 *   create a `ProjectClip` at the drop position.
 */
export function AudioLibraryPanel({
  assets,
  selectedAssetId,
  playingAssetId,
  playProgressFraction,
  isImporting,
  importProgressText,
  alerts,
  onDismissAlert,
  onClearAlerts,
  onImportFiles,
  onSelectAsset,
  onTogglePlayAsset,
  onRemoveAsset,
  onQuickAddAssetToTimeline,
  onUpdateAssetBpm,
}: AudioLibraryPanelProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      onImportFiles(files);
    }
    e.target.value = '';
  };

  const isInternalAssetDrag = (e: DragEvent<HTMLDivElement>) => {
    return Array.from(e.dataTransfer?.types ?? []).includes(MIXORA_ASSET_DRAG_MIME);
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (isInternalAssetDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    if (!isImporting) {
      setIsDraggingOver(true);
    }
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (isInternalAssetDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    if (isInternalAssetDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);
    if (isImporting) return;
    const files = e.dataTransfer?.files;
    if (files && files.length > 0) {
      onImportFiles(files);
    }
  };

  const handleAssetDragStart = (e: DragEvent<HTMLLIElement>, asset: AudioAssetRecord) => {
    e.dataTransfer.setData(MIXORA_ASSET_DRAG_MIME, asset.id);
    e.dataTransfer.setData('text/plain', asset.id);
    e.dataTransfer.effectAllowed = 'copy';
  };

  const totalBytes = assets.reduce((sum, a) => sum + a.byteSize, 0);

  return (
    <section
      aria-label="Audio Library"
      data-testid="audio-library-panel"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={cn(
        'panel flex flex-col overflow-hidden transition',
        isDraggingOver && 'border-cyan-300/70 ring-2 ring-cyan-400/30',
      )}
    >
      {/* Library header */}
      <div className="flex items-center justify-between gap-3 border-b border-white/5 bg-ink-850/70 px-5 py-4">
        <div>
          <h2 className="font-display text-base font-semibold text-fg">Audio Library</h2>
          <p className="mt-0.5 text-xs text-fg-subtle">
            {pluralize(assets.length, 'file')} · {formatBytes(totalBytes)} stored locally
          </p>
        </div>

        <div>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".mp3,.wav,audio/mpeg,audio/mp3,audio/wav,audio/x-wav,audio/wave"
            onChange={handleFileChange}
            data-testid="audio-file-input"
            className="sr-only"
          />
          <Button
            size="sm"
            variant="primary"
            disabled={isImporting}
            leftIcon={
              isImporting ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Upload className="size-4" />
              )
            }
            onClick={() => fileInputRef.current?.click()}
          >
            {isImporting ? 'Importing…' : 'Import Audio'}
          </Button>
        </div>
      </div>

      {/* Dropzone */}
      <div className="border-b border-white/5 p-4">
        <div
          data-testid="audio-dropzone"
          onClick={() => !isImporting && fileInputRef.current?.click()}
          className={cn(
            'group flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed px-4 py-5 text-center transition',
            isDraggingOver
              ? 'border-cyan-300 bg-cyan-400/10'
              : 'border-white/15 bg-ink-900/50 hover:border-violet-400/50 hover:bg-violet-500/[0.06]',
            isImporting && 'pointer-events-none opacity-60',
          )}
        >
          <div className="flex size-10 items-center justify-center rounded-xl bg-violet-500/15 text-violet-300 ring-1 ring-white/10 transition group-hover:scale-105">
            {isImporting ? (
              <Loader2 className="size-5 animate-spin text-cyan-300" aria-hidden />
            ) : (
              <Upload className="size-5" aria-hidden />
            )}
          </div>
          <p className="mt-2.5 text-xs font-semibold text-fg">
            {isImporting
              ? importProgressText ?? 'Decoding & generating waveform…'
              : 'Drag and drop audio files here, or click to browse'}
          </p>
          <p className="mt-1 text-[11px] text-fg-subtle">
            Supports MP3 and WAV · Up to 100 MB per file · Drag items onto timeline tracks
          </p>
        </div>

        {/* Import / validation alerts */}
        {alerts.length > 0 && (
          <div className="mt-3 space-y-2" role="region" aria-label="Import notifications">
            <div className="flex items-center justify-between text-[11px] text-fg-subtle">
              <span>Import notices ({alerts.length})</span>
              {alerts.length > 1 && (
                <button
                  type="button"
                  onClick={onClearAlerts}
                  className="text-xs font-medium text-fg-muted hover:text-fg"
                >
                  Dismiss all
                </button>
              )}
            </div>
            {alerts.map((alert) => (
              <div
                key={alert.id}
                role="alert"
                data-testid="audio-import-alert"
                className={cn(
                  'flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-xs',
                  alert.tone === 'error'
                    ? 'border-rose-400/30 bg-rose-500/10 text-rose-100'
                    : 'border-amber-300/30 bg-amber-400/10 text-amber-100',
                )}
              >
                <AlertCircle
                  className={cn(
                    'mt-0.5 size-4 shrink-0',
                    alert.tone === 'error' ? 'text-rose-300' : 'text-amber-300',
                  )}
                  aria-hidden
                />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{alert.fileName}</p>
                  <p className="mt-0.5 leading-relaxed opacity-90">{alert.message}</p>
                </div>
                <IconButton
                  size="sm"
                  label="Dismiss alert"
                  icon={<X className="size-3.5" />}
                  onClick={() => onDismissAlert(alert.id)}
                />
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Audio Asset List */}
      <div className="flex-1 overflow-y-auto p-3">
        {assets.length === 0 ? (
          <div
            data-testid="audio-library-empty"
            className="flex flex-col items-center justify-center px-4 py-10 text-center"
          >
            <div className="flex size-11 items-center justify-center rounded-xl bg-white/[0.04] text-fg-subtle ring-1 ring-white/10">
              <Music className="size-5" aria-hidden />
            </div>
            <p className="mt-3 text-sm font-medium text-fg">Your project library is empty</p>
            <p className="mt-1 max-w-xs text-xs text-fg-subtle">
              Import one or more MP3 or WAV files above to generate waveforms and drag them onto timeline tracks.
            </p>
          </div>
        ) : (
          <ul data-testid="audio-library-list" className="space-y-2.5">
            {assets.map((asset) => {
              const isSelected = asset.id === selectedAssetId;
              const isPlaying = asset.id === playingAssetId;
              const isConfirmingRemove = confirmRemoveId === asset.id;

              return (
                <li
                  key={asset.id}
                  draggable
                  onDragStart={(e) => handleAssetDragStart(e, asset)}
                  data-testid="audio-library-item"
                  data-asset-id={asset.id}
                  data-asset-name={asset.fileName}
                  title="Drag onto a timeline track lane to add clip"
                  className={cn(
                    'group cursor-grab rounded-xl border p-3 transition active:cursor-grabbing',
                    isSelected
                      ? 'border-violet-400/50 bg-violet-500/10 shadow-[0_0_25px_-10px_rgb(139_92_246_/_0.5)]'
                      : 'border-white/5 bg-white/[0.025] hover:border-white/15 hover:bg-white/[0.04]',
                  )}
                >
                  <div className="flex items-start gap-2.5">
                    <span
                      className="mt-2 text-fg-subtle opacity-60 transition group-hover:opacity-100"
                      title="Drag onto timeline track"
                      aria-hidden
                    >
                      <GripVertical className="size-4" />
                    </span>

                    {/* Play / Pause preview button */}
                    <button
                      type="button"
                      data-testid="library-item-play"
                      aria-label={
                        isPlaying ? `Pause ${asset.fileName}` : `Preview ${asset.fileName}`
                      }
                      onClick={() => onTogglePlayAsset(asset)}
                      className={cn(
                        'mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl transition',
                        isPlaying
                          ? 'bg-brand-gradient text-white shadow-[0_0_16px_-2px_rgb(34_211_238_/_0.7)]'
                          : 'bg-white/[0.07] text-fg hover:bg-violet-500/25 hover:text-violet-100',
                      )}
                    >
                      {isPlaying ? (
                        <Pause className="size-4 fill-current" />
                      ) : (
                        <Play className="size-4 fill-current" />
                      )}
                    </button>

                    {/* Clickable file info */}
                    <button
                      type="button"
                      onClick={() => onSelectAsset(asset)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-2">
                        <FileAudio className="size-3.5 shrink-0 text-violet-300" aria-hidden />
                        <p className="truncate text-sm font-semibold text-fg" title={asset.fileName}>
                          {asset.fileName}
                        </p>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-fg-subtle">
                        <Badge
                          tone={asset.format === 'WAV' ? 'cyan' : 'violet'}
                          className="!px-2 !py-0 text-[10px]"
                        >
                          {asset.format}
                        </Badge>
                        <span className="font-mono text-fg-muted">
                          {formatDuration(asset.durationSec)}
                        </span>
                        <span>·</span>
                        <span>{formatBytes(asset.byteSize)}</span>
                      </div>
                    </button>

                    {/* Quick add to timeline button */}
                    {onQuickAddAssetToTimeline && !isConfirmingRemove && (
                      <IconButton
                        size="sm"
                        label={`Add ${asset.fileName} to timeline`}
                        data-testid="library-item-add-to-timeline"
                        icon={<Plus className="size-4" />}
                        onClick={() => onQuickAddAssetToTimeline(asset)}
                      />
                    )}

                    {/* Remove button */}
                    {!isConfirmingRemove ? (
                      <IconButton
                        size="sm"
                        label={`Remove ${asset.fileName}`}
                        data-testid="library-item-remove"
                        icon={<Trash2 className="size-4" />}
                        onClick={() => setConfirmRemoveId(asset.id)}
                      />
                    ) : (
                      <div className="flex items-center gap-1">
                        <Button
                          size="sm"
                          variant="danger"
                          data-testid="library-item-confirm-remove"
                          className="!h-7 !px-2.5 !text-xs"
                          onClick={() => {
                            setConfirmRemoveId(null);
                            onRemoveAsset(asset);
                          }}
                        >
                          Remove
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="!h-7 !px-2 !text-xs"
                          onClick={() => setConfirmRemoveId(null)}
                        >
                          Cancel
                        </Button>
                      </div>
                    )}
                  </div>

                  {/* Real waveform thumbnail powered by WaveSurfer.js */}
                  <div
                    onClick={() => onSelectAsset(asset)}
                    className="mt-2.5 cursor-pointer rounded-lg bg-ink-900/60 px-2 py-1"
                  >
                    <LibraryWaveform
                      peaks={asset.peaks}
                      durationSec={asset.durationSec}
                      isSelected={isSelected}
                      progressFraction={isSelected ? playProgressFraction : 0}
                    />
                  </div>

                  {/* M8.1 Detected / Manual BPM Badge & Inline Editor */}
                  {onUpdateAssetBpm && (
                    <AssetBpmBadgeEditor asset={asset} onUpdateBpm={onUpdateAssetBpm} />
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
