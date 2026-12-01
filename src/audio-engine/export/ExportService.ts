import type { ProjectRecord } from '@/types/project';
import type { AssetBlobLoader } from '@/audio-engine/types';
import {
  renderProjectOffline,
  type OfflineContextFactory,
} from './OfflineRenderer';
import { encodeWavBlob } from './wavEncoder';
import { encodeMp3Blob } from './mp3Encoder';
import type {
  ExportFormat,
  ExportOptions,
  ExportProgress,
  ExportResult,
} from './types';

const EXPORT_PREFS_STORAGE_KEY = 'mixora.exportPreferences.v1';

export type StoredExportPreferences = Omit<ExportOptions, 'fileName'>;

const DEFAULT_EXPORT_PREFS: StoredExportPreferences = {
  format: 'wav',
  sampleRate: 44100,
  wavBitDepth: 16,
  mp3BitrateKbps: 192,
  channels: 2,
};

/**
 * Loads the user's last export format/quality preferences from `localStorage`.
 */
export function loadExportPreferences(projectSampleRate?: 44100 | 48000): StoredExportPreferences {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(EXPORT_PREFS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<StoredExportPreferences>;
        return {
          format: parsed.format === 'mp3' ? 'mp3' : 'wav',
          sampleRate: parsed.sampleRate === 48000 ? 48000 : 44100,
          wavBitDepth: parsed.wavBitDepth === 24 ? 24 : 16,
          mp3BitrateKbps:
            parsed.mp3BitrateKbps === 128 ||
            parsed.mp3BitrateKbps === 192 ||
            parsed.mp3BitrateKbps === 256 ||
            parsed.mp3BitrateKbps === 320
              ? parsed.mp3BitrateKbps
              : 192,
          channels: parsed.channels === 1 ? 1 : 2,
        };
      }
    }
  } catch {
    /* ignore localStorage errors */
  }
  return {
    ...DEFAULT_EXPORT_PREFS,
    sampleRate: projectSampleRate ?? DEFAULT_EXPORT_PREFS.sampleRate,
  };
}

/**
 * Saves the user's export preferences to `localStorage`.
 */
export function saveExportPreferences(prefs: StoredExportPreferences): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(EXPORT_PREFS_STORAGE_KEY, JSON.stringify(prefs));
    }
  } catch {
    /* ignore localStorage errors */
  }
}

/**
 * Sanitizes an output filename and ensures it ends with `.wav` or `.mp3`.
 */
export function normalizeExportFileName(rawName: string, format: ExportFormat): string {
  const ext = `.${format}`;
  const cleaned = rawName
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
    .replace(/\.(wav|mp3)$/i, '')
    .trim();
  const base = cleaned.length > 0 ? cleaned : 'mixora-mix';
  return `${base}${ext}`;
}

export interface ExportProjectDependencies {
  loadAssetBlob: AssetBlobLoader;
  createOfflineContext?: OfflineContextFactory;
  getCachedBuffer?: (assetId: string) => AudioBuffer | undefined;
  signal?: AbortSignal;
  onProgress?: (progress: ExportProgress) => void;
}

/**
 * Orchestrates the full offline rendering + WAV/MP3 encoding pipeline.
 *
 * Stages & progress weights:
 * 1. `loading-assets` (`0%` → `30%`)
 * 2. `rendering-mix` (`30%` → `65%`)
 * 3. `encoding` (`65%` → `100%`)
 */
export async function exportProjectMix(
  project: ProjectRecord,
  options: ExportOptions,
  deps: ExportProjectDependencies,
): Promise<ExportResult> {
  const { signal, onProgress } = deps;

  const report = (stage: ExportProgress['stage'], fraction: number, message: string) => {
    onProgress?.({
      stage,
      fraction: Math.max(0, Math.min(1, Math.round(fraction * 1000) / 1000)),
      message,
    });
  };

  report('loading-assets', 0.02, 'Preparing project audio assets…');

  const renderOut = await renderProjectOffline({
    project,
    loadAssetBlob: deps.loadAssetBlob,
    sampleRate: options.sampleRate,
    channels: options.channels,
    createOfflineContext: deps.createOfflineContext,
    getCachedBuffer: deps.getCachedBuffer,
    strictAssets: true,
    signal,
    onProgress: (stage, stageFraction, message) => {
      if (stage === 'loading-assets') {
        report('loading-assets', 0.02 + stageFraction * 0.28, message);
      } else {
        report('rendering-mix', 0.3 + stageFraction * 0.35, message);
      }
    },
  });

  const normalizedFileName = normalizeExportFileName(options.fileName, options.format);

  if (options.format === 'wav') {
    report(
      'encoding',
      0.66,
      `Encoding ${options.wavBitDepth}-bit PCM WAV (${options.sampleRate / 1000} kHz)…`,
    );
    const wavBlob = await encodeWavBlob(renderOut.renderedBuffer, {
      bitDepth: options.wavBitDepth,
      channels: options.channels,
      sampleRate: options.sampleRate,
      signal,
      onProgress: (encFrac) => {
        report(
          'encoding',
          0.66 + encFrac * 0.34,
          `Encoding ${options.wavBitDepth}-bit PCM WAV (${Math.round(encFrac * 100)}%)…`,
        );
      },
    });

    report('completed', 1, 'WAV export complete.');
    return {
      blob: wavBlob,
      fileName: normalizedFileName,
      mimeType: 'audio/wav',
      format: 'wav',
      sampleRate: options.sampleRate,
      channels: options.channels,
      durationSec: renderOut.durationSec,
      byteSize: wavBlob.size,
      renderedBuffer: renderOut.renderedBuffer,
    };
  }

  // MP3 encoding
  report(
    'encoding',
    0.66,
    `Encoding MP3 (${options.mp3BitrateKbps} kbps · ${options.sampleRate / 1000} kHz)…`,
  );
  const mp3Blob = await encodeMp3Blob(renderOut.renderedBuffer, {
    bitrateKbps: options.mp3BitrateKbps,
    channels: options.channels,
    sampleRate: options.sampleRate,
    signal,
    onProgress: (encFrac) => {
      report(
        'encoding',
        0.66 + encFrac * 0.34,
        `Encoding MP3 at ${options.mp3BitrateKbps} kbps (${Math.round(encFrac * 100)}%)…`,
      );
    },
  });

  report('completed', 1, 'MP3 export complete.');
  return {
    blob: mp3Blob,
    fileName: normalizedFileName,
    mimeType: 'audio/mpeg',
    format: 'mp3',
    sampleRate: options.sampleRate,
    channels: options.channels,
    durationSec: renderOut.durationSec,
    byteSize: mp3Blob.size,
    renderedBuffer: renderOut.renderedBuffer,
  };
}
