import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  ArrowLeft,
  Clock,
  FileAudio,
  FolderOpen,
  HardDrive,
  Layers,
  Lock,
  Timer,
  Trash2,
} from 'lucide-react';
import { Button, ButtonLink } from '@/components/common/Button';
import { Badge } from '@/components/common/Badge';
import { SaveStatusIndicator } from '@/components/common/SaveStatusIndicator';
import { Waveform } from '@/components/common/Waveform';
import { StorageAlertBanner } from '@/components/dashboard/StorageAlertBanner';
import {
  AudioLibraryPanel,
  type ImportAlertItem,
} from '@/components/editor/AudioLibraryPanel';
import { WaveformPreviewStage } from '@/components/editor/WaveformPreviewStage';
import { ProjectMixPlaybackPanel } from '@/components/editor/ProjectMixPlaybackPanel';
import { ExportPanel } from '@/components/editor/ExportPanel';
import { ModeSwitcher } from '@/components/editor/ModeSwitcher';
import { SimpleModeWorkspace } from '@/components/editor/SimpleModeWorkspace';
import { AutosaveController } from '@/db/autosave';
import { projectRepo } from '@/db/projectRepo';
import { audioAssetService } from '@/db/audioAssetService';
import { useProjects } from '@/hooks/useProjects';
import { useAudioEngine } from '@/hooks/useAudioEngine';
import { useToast } from '@/hooks/useToast';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { accentStyles, ACCENT_ORDER } from '@/lib/accents';
import {
  formatBytes,
  formatDateTime,
  formatDuration,
  formatRelativeDate,
  pluralize,
} from '@/lib/format';
import { PROJECT_NAME_MAX, validateProjectName } from '@/lib/projectName';
import { createId } from '@/lib/id';
import {
  addClipFromAsset,
  alignClipToBeatInProject,
  applyCrossfadeBetweenClips,
  deleteClipFromProject,
  moveClipInProject,
  splitClipAtPlayhead,
  trimClipLeftInProject,
  trimClipRightInProject,
  updateClipTempoInProject,
  updateProjectBeatGridInProject,
  validateAndUpdateClipProperties,
  type ApplyCrossfadeOptions,
  type ClipPropertyPatch,
  type ClipTempoPatch,
} from '@/lib/timelineEditing';
import { getProjectBeatGrid, snapTimeToBeatGrid } from '@/lib/beatGrid';
import {
  TimelineHistoryManager,
  type TimelineHistorySnapshot,
} from '@/lib/timelineHistory';
import {
  appendSongToSimpleMix,
  reorderSimpleModeClip,
  setSimpleModeCrossfade,
  switchProjectEditorMode,
  updateSimpleClipControls,
} from '@/lib/simpleMode';
import { cn } from '@/lib/cn';
import type {
  AudioAssetRecord,
  EditorMode,
  EffectSpec,
  ProjectAccent,
  ProjectBeatGridSettings,
  ProjectRecord,
  SaveStatus,
} from '@/types/project';

/**
 * Editor Workspace Page (`/dashboard/projects/:projectId`).
 *
 * Combines:
 * - Project header with editable project name, metadata badges, and live Save status
 * - Audio Library panel (left) with drag-and-drop MP3 & WAV upload, WaveSurfer thumbnails,
 *   and drag-to-timeline clip creation
 * - Single-file Waveform Preview stage (top right) powered by WaveSurfer.js
 * - Visual Multi-Track Timeline Editor & Mix Engine (middle right) with drag-to-move,
 *   edge trimming, split at playhead, delete, undo/redo (`Ctrl+Z` / `Ctrl+Shift+Z`),
 *   Clip Properties Panel, and live Web Audio API playback via `AudioEngine`
 */
export function ProjectWorkspacePage() {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();
  const { notify } = useToast();
  const {
    getProject,
    getProjectRecord,
    isLoading,
    isStorageAvailable,
    storageError,
    reloadProjects,
    clearStorageError,
    deleteProject,
  } = useProjects();

  const summary = projectId ? getProject(projectId) : undefined;
  const persistedRecord = projectId ? getProjectRecord(projectId) : undefined;

  const [draft, setDraft] = useState<ProjectRecord | null>(persistedRecord ?? null);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [historySnap, setHistorySnap] = useState<TimelineHistorySnapshot | null>(null);
  const [localSaveStatus, setLocalSaveStatus] = useState<SaveStatus>({
    state: 'saved',
    lastSavedAt: persistedRecord?.updatedAt ?? null,
  });
  const [nameError, setNameError] = useState<string | undefined>(undefined);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Audio library & preview state (M2)
  const [assets, setAssets] = useState<AudioAssetRecord[]>([]);
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [playingAssetId, setPlayingAssetId] = useState<string | null>(null);
  const [playProgressFraction, setPlayProgressFraction] = useState(0);
  const [autoPlayToken, setAutoPlayToken] = useState(0);
  const [isImporting, setIsImporting] = useState(false);
  const [importProgressText, setImportProgressText] = useState<string | null>(null);
  const [importAlerts, setImportAlerts] = useState<ImportAlertItem[]>([]);

  // Core Web Audio playback engine (M3)
  const {
    snapshot: engineSnapshot,
    position: enginePosition,
    togglePlay: engineTogglePlay,
    stop: engineStop,
    restart: engineRestart,
    seek: engineSeek,
  } = useAudioEngine(draft);

  useDocumentTitle(draft?.name ?? summary?.name ?? 'Project');

  const autosaveRef = useRef<AutosaveController | null>(null);
  const historyRef = useRef<TimelineHistoryManager | null>(
    persistedRecord ? new TimelineHistoryManager(persistedRecord) : null,
  );
  const loadedProjectIdRef = useRef<string | null>(persistedRecord?.id ?? null);
  const draftRef = useRef<ProjectRecord | null>(draft);
  draftRef.current = draft;

  useEffect(() => {
    const controller = new AutosaveController({
      repo: projectRepo,
      debounceMs: 400,
      onStatusChange: (status) => {
        setLocalSaveStatus(status);
      },
      onSavedRecord: (saved) => {
        setDraft(saved);
        historyRef.current?.syncMetadata(saved);
        void reloadProjects();
      },
    });
    if (persistedRecord) {
      controller.setBaseline(persistedRecord);
    }
    autosaveRef.current = controller;
    return () => {
      void controller.flush();
      controller.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadProjects]);

  useEffect(() => {
    if (!persistedRecord) return;
    if (loadedProjectIdRef.current !== persistedRecord.id || !historyRef.current) {
      loadedProjectIdRef.current = persistedRecord.id;
      autosaveRef.current?.setBaseline(persistedRecord);
      const manager = new TimelineHistoryManager(persistedRecord);
      historyRef.current = manager;
      setHistorySnap(manager.getSnapshot());
      setDraft(persistedRecord);
      setSelectedClipId(null);
    }
  }, [persistedRecord]);

  // Load persisted audio assets for this project from IndexedDB
  const loadAssets = useCallback(async () => {
    if (!projectId || summary?.isSample) return;
    try {
      const list = await audioAssetService.listProjectAssets(projectId);
      setAssets(list);
      setSelectedAssetId((prev) => {
        if (prev && list.some((a) => a.id === prev)) return prev;
        return list[0]?.id ?? null;
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load project audio files.';
      setLocalSaveStatus((prev) => ({
        state: 'error',
        lastSavedAt: prev.lastSavedAt,
        errorMessage: message,
      }));
    }
  }, [projectId, summary?.isSample]);

  useEffect(() => {
    void loadAssets();
  }, [loadAssets]);

  /**
   * Applies a non-history project edit (or commits a discrete timeline edit when `historyLabel` is provided)
   * and schedules debounced IndexedDB autosave.
   */
  const applyDraftChange = useCallback((next: ProjectRecord, historyLabel?: string) => {
    if (!historyRef.current) {
      historyRef.current = new TimelineHistoryManager(draftRef.current ?? next);
    }
    const manager = historyRef.current;
    if (historyLabel) {
      manager.commit(next, historyLabel);
    } else {
      manager.syncMetadata(next);
    }
    setHistorySnap(manager.getSnapshot());
    draftRef.current = next;
    setDraft(next);
    const err = validateProjectName(next.name);
    setNameError(err);
    if (!err) {
      autosaveRef.current?.schedule(next);
    }
  }, []);

  const handleUndo = useCallback(() => {
    const manager = historyRef.current;
    if (!manager) return;
    const restored = manager.undo();
    if (!restored) return;
    setHistorySnap(manager.getSnapshot());
    setDraft(restored);
    setSelectedClipId((prev) => (prev && restored.clips[prev] ? prev : null));
    autosaveRef.current?.schedule(restored);
  }, []);

  const handleRedo = useCallback(() => {
    const manager = historyRef.current;
    if (!manager) return;
    const restored = manager.redo();
    if (!restored) return;
    setHistorySnap(manager.getSnapshot());
    setDraft(restored);
    setSelectedClipId((prev) => (prev && restored.clips[prev] ? prev : null));
    autosaveRef.current?.schedule(restored);
  }, []);

  // Keyboard shortcuts: Ctrl+Z (Undo) and Ctrl+Shift+Z / Ctrl+Y (Redo)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditableInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isEditableInput) return;

      const isMod = e.ctrlKey || e.metaKey;
      if (!isMod) return;

      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if ((key === 'z' && e.shiftKey) || key === 'y') {
        e.preventDefault();
        handleRedo();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo]);

  const handleImportFiles = useCallback(
    async (fileInput: FileList | File[]) => {
      if (!projectId || summary?.isSample) return;
      const files = Array.from(fileInput);
      if (files.length === 0) return;

      setIsImporting(true);
      setLocalSaveStatus((prev) => ({ state: 'saving', lastSavedAt: prev.lastSavedAt }));

      try {
        const results = await audioAssetService.importAudioFiles(
          projectId,
          files,
          (current, total, fileName) => {
            setImportProgressText(`Importing ${current}/${total}: ${fileName}…`);
          },
        );

        const importedAssets: AudioAssetRecord[] = [];
        const newAlerts: ImportAlertItem[] = [];

        for (const res of results) {
          if (res.status === 'imported' && res.asset) {
            importedAssets.push(res.asset);
          } else {
            newAlerts.push({
              id: createId('alrt'),
              fileName: res.fileName,
              message: res.error ?? 'Could not import audio file.',
              tone: res.status === 'duplicate' ? 'warning' : 'error',
            });
          }
        }

        if (newAlerts.length > 0) {
          setImportAlerts((prev) => [...newAlerts, ...prev]);
        }

        const updatedList = await audioAssetService.listProjectAssets(projectId);
        setAssets(updatedList);

        if (importedAssets.length > 0) {
          const newest = importedAssets[importedAssets.length - 1]!;
          setSelectedAssetId(newest.id);
          setLocalSaveStatus({ state: 'saved', lastSavedAt: Date.now() });
          void reloadProjects();
          notify({
            tone: 'success',
            title:
              importedAssets.length === 1
                ? 'Audio file imported'
                : `${importedAssets.length} audio files imported`,
            description:
              importedAssets.length === 1
                ? `"${newest.fileName}" saved to local storage.`
                : 'Saved to local project storage.',
          });
        } else {
          const firstErr = newAlerts[0];
          const isHardStorageErr = results.some(
            (r) =>
              r.errorCode === 'QUOTA_EXCEEDED' ||
              r.errorCode === 'STORAGE_UNAVAILABLE' ||
              r.errorCode === 'DB_OPERATION_FAILED',
          );
          if (isHardStorageErr) {
            setLocalSaveStatus((prev) => ({
              state: 'error',
              lastSavedAt: prev.lastSavedAt,
              errorMessage: firstErr?.message ?? 'Storage error during import.',
            }));
          } else {
            setLocalSaveStatus((prev) => ({
              state: 'saved',
              lastSavedAt: prev.lastSavedAt,
            }));
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to import audio files.';
        setImportAlerts((prev) => [
          {
            id: createId('alrt'),
            fileName: 'Import error',
            message: msg,
            tone: 'error',
          },
          ...prev,
        ]);
        setLocalSaveStatus((prev) => ({
          state: 'error',
          lastSavedAt: prev.lastSavedAt,
          errorMessage: msg,
        }));
      } finally {
        setIsImporting(false);
        setImportProgressText(null);
      }
    },
    [notify, projectId, reloadProjects, summary?.isSample],
  );

  const handleSelectAsset = useCallback((asset: AudioAssetRecord) => {
    setSelectedAssetId((prev) => {
      if (prev !== asset.id) {
        setPlayingAssetId(null);
        setPlayProgressFraction(0);
      }
      return asset.id;
    });
  }, []);

  const handleTogglePlayAsset = useCallback(
    (asset: AudioAssetRecord) => {
      if (selectedAssetId !== asset.id) {
        setSelectedAssetId(asset.id);
        setPlayProgressFraction(0);
        setAutoPlayToken((t) => t + 1);
      } else {
        setAutoPlayToken((t) => t + 1);
      }
    },
    [selectedAssetId],
  );

  const handleUpdateAssetBpm = useCallback(
    async (asset: AudioAssetRecord, manualBpm: number | null) => {
      if (!projectId) return;
      setLocalSaveStatus((prev) => ({ state: 'saving', lastSavedAt: prev.lastSavedAt }));
      try {
        const updated = await audioAssetService.updateAssetBpm(
          projectId,
          asset.id,
          manualBpm,
        );
        setAssets((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));

        // Re-sync any clips referencing this asset that have `syncToProjectBpm === true`
        const currentDraft = draftRef.current;
        if (currentDraft) {
          let syncedProject = currentDraft;
          let changed = false;
          for (const clip of Object.values(currentDraft.clips)) {
            if (clip.assetId === updated.id && clip.syncToProjectBpm) {
              syncedProject = updateClipTempoInProject(
                syncedProject,
                clip.id,
                { syncToProjectBpm: true },
                updated,
              );
              changed = true;
            }
          }
          if (changed) {
            applyDraftChange(syncedProject);
          }
        }

        setLocalSaveStatus({ state: 'saved', lastSavedAt: Date.now() });
        void reloadProjects();
        notify({
          tone: 'success',
          title: manualBpm !== null ? 'BPM updated' : 'BPM reset',
          description:
            manualBpm !== null
              ? `"${asset.fileName}" BPM set to ${updated.manualBpm} BPM.`
              : `"${asset.fileName}" restored to auto-detected BPM.`,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not update BPM.';
        setLocalSaveStatus((prev) => ({
          state: 'error',
          lastSavedAt: prev.lastSavedAt,
          errorMessage: msg,
        }));
        throw err;
      }
    },
    [applyDraftChange, notify, projectId, reloadProjects],
  );

  const handleRemoveAsset = useCallback(
    async (asset: AudioAssetRecord) => {
      if (!projectId) return;
      setLocalSaveStatus((prev) => ({ state: 'saving', lastSavedAt: prev.lastSavedAt }));
      try {
        await audioAssetService.removeAudioAsset(projectId, asset.id);
        const remaining = await audioAssetService.listProjectAssets(projectId);
        setAssets(remaining);
        // Also remove any clips in local draft that referenced the removed asset
        setDraft((prev) => {
          if (!prev) return prev;
          const nextClips = { ...prev.clips };
          for (const [cid, clip] of Object.entries(nextClips)) {
            if (clip.assetId === asset.id) delete nextClips[cid];
          }
          const updated = { ...prev, clips: nextClips };
          historyRef.current?.syncMetadata(updated);
          if (historyRef.current) setHistorySnap(historyRef.current.getSnapshot());
          return updated;
        });
        setSelectedAssetId((prev) => {
          if (prev === asset.id) {
            setPlayingAssetId(null);
            setPlayProgressFraction(0);
            return remaining[0]?.id ?? null;
          }
          return prev;
        });
        setLocalSaveStatus({ state: 'saved', lastSavedAt: Date.now() });
        void reloadProjects();
        notify({
          tone: 'success',
          title: 'Audio file removed',
          description: `"${asset.fileName}" was removed from this project.`,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not remove audio file.';
        setLocalSaveStatus((prev) => ({
          state: 'error',
          lastSavedAt: prev.lastSavedAt,
          errorMessage: msg,
        }));
        notify({
          tone: 'error',
          title: 'Remove failed',
          description: msg,
        });
      }
    },
    [applyDraftChange, notify, projectId, reloadProjects],
  );

  const selectedAsset = assets.find((a) => a.id === selectedAssetId) ?? null;

  const handlePlaybackChange = useCallback(
    (playing: boolean, currentTimeSec: number) => {
      if (!selectedAsset) {
        setPlayingAssetId(null);
        setPlayProgressFraction(0);
        return;
      }
      setPlayingAssetId(playing ? selectedAsset.id : null);
      const frac =
        selectedAsset.durationSec > 0
          ? Math.max(0, Math.min(1, currentTimeSec / selectedAsset.durationSec))
          : 0;
      setPlayProgressFraction(frac);
    },
    [selectedAsset],
  );

  // Continuous drag / trim gesture handlers (coalesced into 1 undo step on mouseup)
  const handleBeginClipGesture = useCallback((label: string) => {
    const current = draftRef.current;
    if (!historyRef.current && current) {
      historyRef.current = new TimelineHistoryManager(current);
    }
    historyRef.current?.beginGesture(label);
  }, []);

  const handleMoveClipPreview = useCallback(
    (clipId: string, target: { start?: number; trackId?: string }) => {
      const current = draftRef.current;
      if (!current) return;
      const next = moveClipInProject(current, clipId, target);
      draftRef.current = next;
      historyRef.current?.updateGesture(next);
      setDraft(next);
    },
    [],
  );

  const handleTrimClipLeftPreview = useCallback((clipId: string, newTimelineStart: number) => {
    const current = draftRef.current;
    if (!current) return;
    const next = trimClipLeftInProject(current, clipId, newTimelineStart);
    draftRef.current = next;
    historyRef.current?.updateGesture(next);
    setDraft(next);
  }, []);

  const handleTrimClipRightPreview = useCallback(
    (clipId: string, newDurationSec: number, assetDurationSec: number) => {
      const current = draftRef.current;
      if (!current) return;
      const next = trimClipRightInProject(current, clipId, newDurationSec, assetDurationSec);
      draftRef.current = next;
      historyRef.current?.updateGesture(next);
      setDraft(next);
    },
    [],
  );

  const handleCommitClipGesture = useCallback(() => {
    const manager = historyRef.current;
    if (!manager) return;
    const { project: finalProject, committed } = manager.commitGesture(draftRef.current ?? undefined);
    draftRef.current = finalProject;
    setHistorySnap(manager.getSnapshot());
    setDraft(finalProject);
    if (committed) {
      autosaveRef.current?.schedule(finalProject);
    }
  }, []);

  if (isLoading && !summary) {
    return (
      <div className="panel p-10 text-center text-sm text-fg-muted">
        Loading project from browser storage…
      </div>
    );
  }

  if (!summary) {
    return (
      <div className="panel p-10 text-center">
        <FolderOpen className="mx-auto size-10 text-fg-subtle" aria-hidden />
        <h1 className="mt-4 font-display text-xl font-semibold text-fg">Project not found</h1>
        <p className="mt-2 text-sm text-fg-muted">
          This project does not exist in local browser storage or may have been deleted.
        </p>
        <ButtonLink to="/dashboard/projects" className="mt-6" leftIcon={<ArrowLeft className="size-4" />}>
          Back to My Projects
        </ButtonLink>
      </div>
    );
  }

  // Read-only view for sample projects
  if (summary.isSample || !draft) {
    const sampleAccent = accentStyles[summary.accent];
    return (
      <div>
        <div className="mb-6 flex items-center justify-between gap-4">
          <Link
            to="/dashboard"
            className="inline-flex items-center gap-2 text-sm font-medium text-fg-muted transition hover:text-fg"
          >
            <ArrowLeft className="size-4" /> Back to Dashboard
          </Link>
          <Badge tone="amber">Sample Project · Read-only</Badge>
        </div>

        <div className="panel overflow-hidden">
          <div className={cn('relative h-36 bg-gradient-to-br p-6', sampleAccent.gradient)}>
            <div className="absolute inset-0 bg-ink-900/40" />
            <div className="relative flex items-center justify-between">
              <div>
                <h1 className="font-display text-2xl font-semibold text-fg">{summary.name}</h1>
                <p className="mt-1 flex items-center gap-2 text-xs text-fg-muted">
                  <Lock className="size-3.5" /> Sample preview project — cannot be modified or deleted
                </p>
              </div>
              <span className="rounded-lg bg-ink-900/80 px-3 py-1 font-mono text-sm text-fg ring-1 ring-white/10">
                {formatDuration(summary.durationSec)}
              </span>
            </div>
            <div className="relative mt-4 h-14">
              <Waveform seed={summary.waveSeed} bars={120} from={sampleAccent.fill} to="#22d3ee" />
            </div>
          </div>

          <div className="grid gap-4 p-6 sm:grid-cols-3">
            <div className="rounded-xl bg-white/[0.03] p-4 ring-1 ring-white/5">
              <p className="text-xs text-fg-subtle">Duration</p>
              <p className="mt-1 font-semibold text-fg">{formatDuration(summary.durationSec)}</p>
            </div>
            <div className="rounded-xl bg-white/[0.03] p-4 ring-1 ring-white/5">
              <p className="text-xs text-fg-subtle">Tracks</p>
              <p className="mt-1 font-semibold text-fg">{pluralize(summary.trackCount, 'track')}</p>
            </div>
            <div className="rounded-xl bg-white/[0.03] p-4 ring-1 ring-white/5">
              <p className="text-xs text-fg-subtle">Clips</p>
              <p className="mt-1 font-semibold text-fg">{pluralize(summary.clipCount, 'clip')}</p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const accent = accentStyles[draft.accent];
  const totalLibraryDurationSec = assets.reduce((sum, a) => sum + a.durationSec, 0);
  const totalLibraryBytes = assets.reduce((sum, a) => sum + a.byteSize, 0);

  const handleNameChange = (newName: string) => {
    applyDraftChange({
      ...draft,
      name: newName,
    });
  };

  const handleAccentChange = (newAccent: ProjectAccent) => {
    if (newAccent === draft.accent) return;
    applyDraftChange({
      ...draft,
      accent: newAccent,
    });
  };

  const handleSampleRateChange = (sampleRate: 44100 | 48000) => {
    if (sampleRate === draft.sampleRate) return;
    applyDraftChange({
      ...draft,
      sampleRate,
    });
  };

  const handleMasterVolumeChange = (volume: number) => {
    applyDraftChange({
      ...draft,
      master: {
        ...draft.master,
        volume,
      },
    });
  };

  const handleTrackVolumeChange = (trackId: string, volume: number) => {
    applyDraftChange({
      ...draft,
      tracks: draft.tracks.map((t) => (t.id === trackId ? { ...t, volume } : t)),
    });
  };

  const handleTrackPanChange = (trackId: string, pan: number) => {
    applyDraftChange({
      ...draft,
      tracks: draft.tracks.map((t) => (t.id === trackId ? { ...t, pan } : t)),
    });
  };

  const handleTrackMuteToggle = (trackId: string) => {
    applyDraftChange({
      ...draft,
      tracks: draft.tracks.map((t) => (t.id === trackId ? { ...t, mute: !t.mute } : t)),
    });
  };

  const handleTrackSoloToggle = (trackId: string) => {
    applyDraftChange({
      ...draft,
      tracks: draft.tracks.map((t) => (t.id === trackId ? { ...t, solo: !t.solo } : t)),
    });
  };

  const handleAddTrack = () => {
    const nextIndex = draft.tracks.length + 1;
    const nextAccent = ACCENT_ORDER[draft.tracks.length % ACCENT_ORDER.length] ?? 'blue';
    const nextTrack = {
      id: createId('trk'),
      name: `Track ${nextIndex}`,
      color: accentStyles[nextAccent].fill,
      volume: 1,
      pan: 0,
      mute: false,
      solo: false,
      effects: [],
    };
    applyDraftChange(
      {
        ...draft,
        tracks: [...draft.tracks, nextTrack],
      },
      `Add track "${nextTrack.name}"`,
    );
  };

  const handleAddClipToTrack = (
    trackId: string,
    asset: AudioAssetRecord,
    options?: {
      startSec?: number;
      gain?: number;
      fadeInSec?: number;
      fadeOutSec?: number;
    },
  ) => {
    const { project: nextProject, clip } = addClipFromAsset(draft, trackId, asset, {
      timelineStart: options?.startSec ?? 0,
      gain: options?.gain ?? 1,
      fadeInSec: options?.fadeInSec ?? 0,
      fadeOutSec: options?.fadeOutSec ?? 0,
    });
    setSelectedClipId(clip.id);
    applyDraftChange(nextProject, `Add clip "${clip.name}"`);
  };

  const handleQuickAddAssetToTimeline = (asset: AudioAssetRecord) => {
    const mainTrackId = draft.simple.mainTrackId || draft.tracks[0]?.id;
    if (!mainTrackId) return;
    // Append after the last clip on the main track (snapping to beat grid if enabled)
    const mainClips = Object.values(draft.clips).filter((c) => c.trackId === mainTrackId);
    const rawStart = mainClips.reduce((max, c) => Math.max(max, c.start + c.duration), 0);
    const nextStart = snapTimeToBeatGrid(rawStart, getProjectBeatGrid(draft));
    handleAddClipToTrack(mainTrackId, asset, { startSec: nextStart });
  };

  const handleUpdateBeatGrid = (
    patch: Partial<ProjectBeatGridSettings>,
    historyLabel?: string,
  ) => {
    const assetsMap = new Map(assets.map((a) => [a.id, a]));
    const nextProject = updateProjectBeatGridInProject(draft, patch, assetsMap);
    applyDraftChange(nextProject, historyLabel);
  };

  const handleUpdateClipTempo = (
    clipId: string,
    patch: ClipTempoPatch,
    historyLabel?: string,
  ) => {
    const clip = draft.clips[clipId];
    if (!clip) return;
    const asset = assets.find((a) => a.id === clip.assetId);
    const nextProject = updateClipTempoInProject(draft, clipId, patch, asset);
    applyDraftChange(nextProject, historyLabel);
  };

  const handleAlignClipToBeat = (clipId: string) => {
    const clip = draft.clips[clipId];
    if (!clip) return;
    const asset = assets.find((a) => a.id === clip.assetId);
    const nextProject = alignClipToBeatInProject(draft, clipId, asset);
    if (nextProject === draft) {
      notify({
        tone: 'info',
        title: 'Already aligned',
        description: `"${clip.name}" is already aligned to the beat grid.`,
      });
      return;
    }
    applyDraftChange(nextProject, `Align "${clip.name}" to beat`);
    notify({
      tone: 'success',
      title: 'Aligned to beat',
      description: `Aligned "${clip.name}" using its first beat offset.`,
    });
  };

  const handleSplitSelectedClip = () => {
    if (!selectedClipId) return;
    const splitResult = splitClipAtPlayhead(draft, selectedClipId, enginePosition);
    if (!splitResult) {
      notify({
        tone: 'info',
        title: 'Cannot split clip here',
        description: 'Move the playhead inside the selected clip (at least 0.1s from either edge) to split it.',
      });
      return;
    }
    setSelectedClipId(splitResult.rightClip.id);
    applyDraftChange(splitResult.project, `Split clip "${splitResult.leftClip.name}"`);
  };

  const handleRemoveClip = (clipId: string) => {
    const existing = draft.clips[clipId];
    if (!existing) return;
    const nextProject = deleteClipFromProject(draft, clipId);
    if (selectedClipId === clipId) {
      setSelectedClipId(null);
    }
    applyDraftChange(nextProject, `Delete clip "${existing.name}"`);
  };

  const handleApplyClipProperties = (
    clipId: string,
    patch: ClipPropertyPatch,
  ): { valid: boolean; error?: string } => {
    const existing = draft.clips[clipId];
    if (!existing) return { valid: false, error: 'Clip not found.' };
    const asset = assets.find((a) => a.id === existing.assetId);
    const assetDur = asset?.durationSec ?? existing.offset + existing.duration;

    const validation = validateAndUpdateClipProperties(existing, patch, assetDur);
    if (!validation.valid || !validation.clip) {
      return { valid: false, error: validation.error };
    }

    const nextProject: ProjectRecord = {
      ...draft,
      clips: {
        ...draft.clips,
        [clipId]: validation.clip,
      },
    };
    applyDraftChange(nextProject, `Update clip "${validation.clip.name}"`);
    return { valid: true };
  };

  const handleApplyCrossfade = (
    leadingClipId: string,
    trailingClipId: string,
    options?: ApplyCrossfadeOptions,
  ) => {
    const result = applyCrossfadeBetweenClips(
      draft,
      leadingClipId,
      trailingClipId,
      options,
    );
    if (!result) return;
    applyDraftChange(
      result.project,
      `Crossfade clips (${result.crossfadeDurationSec.toFixed(2)}s)`,
    );
    notify({
      tone: 'success',
      title: 'Crossfade applied',
      description: `Applied ${result.crossfadeDurationSec.toFixed(2)}s ${result.curve === 'equalPower' ? 'equal-power' : result.curve} crossfade.`,
    });
  };

  const handleUpdateTrackEffects = (
    trackId: string,
    effects: EffectSpec[],
    label?: string,
  ) => {
    const nextProject: ProjectRecord = {
      ...draft,
      tracks: draft.tracks.map((t) => (t.id === trackId ? { ...t, effects } : t)),
    };
    applyDraftChange(nextProject, label);
  };

  const handleUpdateMasterEffects = (
    effects: EffectSpec[],
    label?: string,
  ) => {
    const nextProject: ProjectRecord = {
      ...draft,
      master: {
        ...draft.master,
        effects,
      },
    };
    applyDraftChange(nextProject, label);
  };

  const handleSwitchMode = (nextMode: EditorMode) => {
    if (draft.editorMode === nextMode) return;
    const nextProject = switchProjectEditorMode(draft, nextMode);
    // Do not push mode switch onto undo stack or disrupt active playback; persist immediately.
    applyDraftChange(nextProject);
    void autosaveRef.current?.flush();
  };

  const handleSimpleAppendSong = (asset: AudioAssetRecord) => {
    const result = appendSongToSimpleMix(draft, asset);
    if (!result) return;
    setSelectedClipId(result.clip.id);
    applyDraftChange(result.project, `Add "${result.clip.name}" to mix`);
  };

  const handleSimpleReorderClip = (clipId: string, targetIndex: number) => {
    const nextProject = reorderSimpleModeClip(draft, clipId, targetIndex);
    applyDraftChange(nextProject, 'Rearrange song order');
  };

  const handleSimpleUpdateClip = (
    clipId: string,
    patch: {
      gain?: number;
      fadeInSec?: number;
      fadeOutSec?: number;
      sourceStart?: number;
      sourceEnd?: number;
    },
    historyLabel?: string,
  ) => {
    const clip = draft.clips[clipId];
    if (!clip) return;
    const asset = assets.find((a) => a.id === clip.assetId);
    const assetDur = asset?.durationSec ?? clip.offset + clip.duration;
    const nextProject = updateSimpleClipControls(draft, clipId, patch, assetDur);
    applyDraftChange(nextProject, historyLabel);
  };

  const handleSimpleSetCrossfade = (
    leadingClipId: string,
    trailingClipId: string,
    durationSec: number,
  ) => {
    const nextProject = setSimpleModeCrossfade(
      draft,
      leadingClipId,
      trailingClipId,
      durationSec,
      'equalPower',
    );
    applyDraftChange(
      nextProject,
      durationSec > 0 ? `Crossfade songs (${durationSec.toFixed(1)}s)` : 'Remove crossfade',
    );
    notify({
      tone: 'success',
      title: durationSec > 0 ? 'Crossfade applied' : 'Crossfade removed',
      description:
        durationSec > 0
          ? `Smooth ${durationSec.toFixed(1)}s equal-power blend between your songs.`
          : 'Songs now play back-to-back without overlap.',
    });
  };

  const handleDeleteProject = async () => {
    try {
      autosaveRef.current?.dispose();
      await deleteProject(draft.id);
      notify({
        tone: 'success',
        title: 'Project deleted',
        description: `"${draft.name}" and its audio files were removed from browser storage.`,
      });
      navigate('/dashboard/projects');
    } catch (err) {
      notify({
        tone: 'error',
        title: 'Could not delete project',
        description: err instanceof Error ? err.message : 'Delete failed.',
      });
    }
  };

  return (
    <div>
      {storageError && (
        <StorageAlertBanner
          message={storageError}
          isStorageAvailable={isStorageAvailable}
          onRetry={() => void reloadProjects()}
          onDismiss={clearStorageError}
        />
      )}

      {/* Top navigation & live save status */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
        <Link
          to="/dashboard"
          className="inline-flex items-center gap-2 text-sm font-medium text-fg-muted transition hover:text-fg"
        >
          <ArrowLeft className="size-4" /> Back to Dashboard
        </Link>
        <div className="flex items-center gap-3">
          <SaveStatusIndicator status={localSaveStatus} showTimestamp />
        </div>
      </div>

      {/* Project Header Bar */}
      <div className="panel mb-6 overflow-hidden">
        <div className={cn('relative bg-gradient-to-br p-5 sm:p-6', accent.gradient)}>
          <div className="absolute inset-0 bg-ink-900/50" />
          <div className="relative flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="min-w-0 flex-1">
              <label htmlFor="workspace-project-name" className="block text-xs font-medium text-fg-muted">
                Project Name
              </label>
              <input
                id="workspace-project-name"
                type="text"
                value={draft.name}
                maxLength={PROJECT_NAME_MAX}
                onChange={(e) => handleNameChange(e.target.value)}
                onBlur={() => void autosaveRef.current?.flush()}
                aria-invalid={nameError ? true : undefined}
                className={cn(
                  'mt-1 w-full max-w-lg rounded-xl border bg-ink-900/80 px-4 py-2 font-display text-lg font-semibold text-fg outline-none transition sm:text-xl',
                  nameError
                    ? 'border-rose-400/70 focus:border-rose-400'
                    : 'border-white/10 hover:border-white/20 focus:border-violet-400/70',
                )}
              />
              {nameError && <p className="mt-1.5 text-xs text-rose-300">{nameError}</p>}
              <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-fg-subtle">
                <span className="inline-flex items-center gap-1">
                  <HardDrive className="size-3.5 text-cyan-300" aria-hidden />
                  Created {formatDateTime(draft.createdAt)}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="size-3.5 text-violet-300" aria-hidden />
                  Modified {formatRelativeDate(draft.updatedAt)}
                </span>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <ModeSwitcher mode={draft.editorMode} onChange={handleSwitchMode} />
              <div className="hidden flex-wrap items-center gap-2 sm:flex">
                <Badge tone="violet">{pluralize(assets.length, 'audio file')}</Badge>
                <Badge tone="blue">{formatBytes(totalLibraryBytes)}</Badge>
                <Badge tone="cyan">{draft.sampleRate / 1000} kHz</Badge>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Main Editor Workspace: Shared Audio Library (Left) + Active Mode View (Right) */}
      <div className="grid gap-6 lg:grid-cols-[400px_1fr] xl:grid-cols-[440px_1fr]">
        <div className="flex flex-col gap-6">
          <AudioLibraryPanel
            assets={assets}
            selectedAssetId={selectedAsset?.id ?? null}
            playingAssetId={playingAssetId}
            playProgressFraction={playProgressFraction}
            isImporting={isImporting}
            importProgressText={importProgressText}
            alerts={importAlerts}
            onDismissAlert={(id) => setImportAlerts((list) => list.filter((a) => a.id !== id))}
            onClearAlerts={() => setImportAlerts([])}
            onImportFiles={(files) => void handleImportFiles(files)}
            onSelectAsset={handleSelectAsset}
            onTogglePlayAsset={handleTogglePlayAsset}
            onRemoveAsset={(asset) => void handleRemoveAsset(asset)}
            onQuickAddAssetToTimeline={
              draft.editorMode === 'simple'
                ? handleSimpleAppendSong
                : handleQuickAddAssetToTimeline
            }
            onUpdateAssetBpm={handleUpdateAssetBpm}
          />

          {/* Keep single-song WaveSurfer preview accessible in Simple Mode too */}
          {draft.editorMode === 'simple' && selectedAsset && (
            <WaveformPreviewStage
              asset={selectedAsset}
              autoPlayToken={autoPlayToken}
              onPlaybackChange={handlePlaybackChange}
            />
          )}
        </div>

        <div className="flex flex-col gap-6">
          {draft.editorMode === 'simple' ? (
            <SimpleModeWorkspace
              project={draft}
              assets={assets}
              selectedClipId={selectedClipId}
              onSelectClip={setSelectedClipId}
              snapshot={engineSnapshot}
              position={enginePosition}
              canUndo={historySnap?.canUndo ?? false}
              canRedo={historySnap?.canRedo ?? false}
              undoLabel={historySnap?.undoLabel ?? null}
              redoLabel={historySnap?.redoLabel ?? null}
              onUndo={handleUndo}
              onRedo={handleRedo}
              onTogglePlay={() => void engineTogglePlay()}
              onStop={engineStop}
              onRestart={() => void engineRestart()}
              onSeek={engineSeek}
              onMasterVolumeChange={handleMasterVolumeChange}
              onAppendSong={handleSimpleAppendSong}
              onReorderClip={handleSimpleReorderClip}
              onUpdateSimpleClip={handleSimpleUpdateClip}
              onSetSimpleCrossfade={handleSimpleSetCrossfade}
              onUpdateBeatGrid={handleUpdateBeatGrid}
              onUpdateClipTempo={handleUpdateClipTempo}
              onSplitSelectedClip={handleSplitSelectedClip}
              onRemoveClip={handleRemoveClip}
              onSwitchToStudioMode={() => handleSwitchMode('studio')}
              onReimportExportedFile={(file) => void handleImportFiles([file])}
            />
          ) : (
            <div data-testid="studio-mode-workspace" className="flex flex-col gap-6">
              <WaveformPreviewStage
                asset={selectedAsset}
                autoPlayToken={autoPlayToken}
                onPlaybackChange={handlePlaybackChange}
              />

              {/* Studio Mode: Interactive Multi-Track Timeline Editor, Effects & Mix Engine */}
              <ProjectMixPlaybackPanel
                project={draft}
                assets={assets}
                selectedAsset={selectedAsset}
                selectedClipId={selectedClipId}
                onSelectClip={setSelectedClipId}
                snapshot={engineSnapshot}
                position={enginePosition}
                canUndo={historySnap?.canUndo ?? false}
                canRedo={historySnap?.canRedo ?? false}
                undoLabel={historySnap?.undoLabel ?? null}
                redoLabel={historySnap?.redoLabel ?? null}
                onUndo={handleUndo}
                onRedo={handleRedo}
                onTogglePlay={() => void engineTogglePlay()}
                onStop={engineStop}
                onRestart={() => void engineRestart()}
                onSeek={engineSeek}
                onMasterVolumeChange={handleMasterVolumeChange}
                onTrackVolumeChange={handleTrackVolumeChange}
                onTrackPanChange={handleTrackPanChange}
                onTrackMuteToggle={handleTrackMuteToggle}
                onTrackSoloToggle={handleTrackSoloToggle}
                onAddTrack={handleAddTrack}
                onAddClipToTrack={handleAddClipToTrack}
                onBeginClipGesture={handleBeginClipGesture}
                onMoveClipPreview={handleMoveClipPreview}
                onTrimClipLeftPreview={handleTrimClipLeftPreview}
                onTrimClipRightPreview={handleTrimClipRightPreview}
                onCommitClipGesture={handleCommitClipGesture}
                onSplitSelectedClip={handleSplitSelectedClip}
                onRemoveClip={handleRemoveClip}
                onApplyClipProperties={handleApplyClipProperties}
                onUpdateBeatGrid={handleUpdateBeatGrid}
                onUpdateClipTempo={handleUpdateClipTempo}
                onAlignClipToBeat={handleAlignClipToBeat}
                onApplyCrossfade={handleApplyCrossfade}
                onUpdateTrackEffects={handleUpdateTrackEffects}
                onUpdateMasterEffects={handleUpdateMasterEffects}
              />

              {/* Studio Mode: Full Offline Audio Rendering & Export Panel (WAV / MP3) */}
              <ExportPanel
                project={draft}
                onReimportExportedFile={(file) => void handleImportFiles([file])}
              />
            </div>
          )}

          {/* Project Overview & Configuration */}
          <div className="panel p-6">
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl bg-white/[0.03] p-3.5 ring-1 ring-white/5">
                <dt className="flex items-center gap-1.5 text-xs text-fg-subtle">
                  <FileAudio className="size-3.5" aria-hidden /> Library Files
                </dt>
                <dd className="mt-1 text-sm font-semibold text-fg">
                  {pluralize(assets.length, 'file')}
                </dd>
              </div>
              <div className="rounded-xl bg-white/[0.03] p-3.5 ring-1 ring-white/5">
                <dt className="flex items-center gap-1.5 text-xs text-fg-subtle">
                  <Timer className="size-3.5" aria-hidden /> Library Audio
                </dt>
                <dd className="mt-1 font-mono text-sm font-semibold text-fg">
                  {formatDuration(totalLibraryDurationSec)}
                </dd>
              </div>
              <div className="rounded-xl bg-white/[0.03] p-3.5 ring-1 ring-white/5">
                <dt className="flex items-center gap-1.5 text-xs text-fg-subtle">
                  <Layers className="size-3.5" aria-hidden /> Tracks
                </dt>
                <dd className="mt-1 text-sm font-semibold text-fg">
                  {pluralize(draft.tracks.length, 'track')}
                </dd>
              </div>
              <div className="rounded-xl bg-white/[0.03] p-3.5 ring-1 ring-white/5">
                <dt className="flex items-center gap-1.5 text-xs text-fg-subtle">
                  <Clock className="size-3.5" aria-hidden /> Last Saved
                </dt>
                <dd className="mt-1 text-sm font-semibold text-fg">
                  {formatRelativeDate(draft.updatedAt)}
                </dd>
              </div>
            </dl>

            {/* Color Accent & Sample Rate */}
            <div className="mt-5 grid gap-5 border-t border-white/5 pt-5 sm:grid-cols-2">
              <div>
                <p className="text-xs font-semibold tracking-wider text-fg-subtle uppercase">Color Accent</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {ACCENT_ORDER.map((item) => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => handleAccentChange(item)}
                      className={cn(
                        'inline-flex items-center gap-2 rounded-xl px-3 py-1.5 text-xs font-medium capitalize ring-1 transition ring-inset',
                        draft.accent === item
                          ? 'bg-white/[0.12] text-fg ring-violet-400/60'
                          : 'bg-white/[0.04] text-fg-muted ring-white/10 hover:text-fg',
                      )}
                    >
                      <span
                        className="size-2.5 rounded-full"
                        style={{ backgroundColor: accentStyles[item].fill }}
                      />
                      {item}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="text-xs font-semibold tracking-wider text-fg-subtle uppercase">
                  Target Sample Rate
                </p>
                <div className="mt-2 flex gap-2">
                  {([44100, 48000] as const).map((rate) => (
                    <button
                      key={rate}
                      type="button"
                      onClick={() => handleSampleRateChange(rate)}
                      className={cn(
                        'rounded-xl px-3.5 py-1.5 font-mono text-xs font-medium ring-1 transition ring-inset',
                        draft.sampleRate === rate
                          ? 'bg-white/[0.12] text-fg ring-cyan-300/60'
                          : 'bg-white/[0.04] text-fg-muted ring-white/10 hover:text-fg',
                      )}
                    >
                      {rate / 1000} kHz
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Project Deletion */}
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-white/5 pt-5">
              <p className="text-xs text-fg-subtle">
                Deleting this project also removes all of its stored audio files from IndexedDB.
              </p>
              {!confirmDelete ? (
                <Button
                  variant="ghost"
                  size="sm"
                  leftIcon={<Trash2 className="size-4" />}
                  onClick={() => setConfirmDelete(true)}
                >
                  Delete Project
                </Button>
              ) : (
                <div className="flex items-center gap-2">
                  <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>
                    Cancel
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    leftIcon={<Trash2 className="size-4" />}
                    onClick={() => void handleDeleteProject()}
                  >
                    Confirm Delete
                  </Button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
