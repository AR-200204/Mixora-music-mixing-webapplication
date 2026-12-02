import { db, isIndexedDbAvailable, type MixoraDatabase } from '@/db/database';
import { MixoraDatabaseError, toDatabaseError } from '@/db/errors';
import { isSampleProjectId } from '@/db/projectRepo';
import { createId } from '@/lib/id';
import { normalizeProjectRecord } from '@/lib/projectFactory';
import {
  checkBrowserAudioMimeSupport,
  computeAudioFingerprint,
  validateAudioFileCandidate,
  verifyAudioHeaderBytes,
} from '@/audio/validation';
import { clampBpm, validateManualBpm } from '@/audio/bpmDetector';
import { decodeAudioMetadataAndPeaks, type DecodedAudioMetadata } from '@/audio/decoder';
import type { AudioAssetRecord } from '@/types/project';

export type AudioDecoderFn = (arrayBuffer: ArrayBuffer) => Promise<DecodedAudioMetadata>;

export interface ImportAudioFileResult {
  status: 'imported' | 'duplicate' | 'error';
  fileName: string;
  asset?: AudioAssetRecord;
  error?: string;
  errorCode?: string;
}

function assertStorageReady(): void {
  if (!isIndexedDbAvailable()) {
    throw new MixoraDatabaseError(
      'STORAGE_UNAVAILABLE',
      'Local browser storage (IndexedDB) is not available in this browser.',
    );
  }
}

/**
 * Service and repository for importing, persisting, listing, and removing
 * audio assets in IndexedDB (`audioAssets` table).
 *
 * Key guarantees:
 * - Processes files sequentially during multi-file upload so the browser never
 *   decodes all files simultaneously.
 * - Validates format (MP3/WAV), file size, header magic bytes, and browser decoding compatibility.
 * - Detects duplicates within the same project by SHA-256 content fingerprint
 *   so identical audio blobs are not duplicated in IndexedDB.
 * - Safely removes any referencing project clips when an audio asset is removed,
 *   keeping project data consistent.
 */
export class AudioAssetService {
  private readonly database: MixoraDatabase;
  private readonly decodeFn: AudioDecoderFn;

  constructor(database: MixoraDatabase = db, decodeFn: AudioDecoderFn = decodeAudioMetadataAndPeaks) {
    this.database = database;
    this.decodeFn = decodeFn;
  }

  /**
   * Lists all audio assets belonging to `projectId`, ordered by creation time.
   */
  async listProjectAssets(projectId: string): Promise<AudioAssetRecord[]> {
    assertStorageReady();
    try {
      return await this.database.audioAssets.where('projectId').equals(projectId).sortBy('createdAt');
    } catch (err) {
      throw toDatabaseError(err, 'Failed to load audio files from local storage.');
    }
  }

  /**
   * Retrieves a single audio asset by ID.
   */
  async getAsset(assetId: string): Promise<AudioAssetRecord | undefined> {
    assertStorageReady();
    try {
      return await this.database.audioAssets.get(assetId);
    } catch (err) {
      throw toDatabaseError(err, 'Failed to read audio file from local storage.');
    }
  }

  /**
   * Imports a single `File` into `projectId`, storing the original `Blob`,
   * decoded metadata, and real waveform peaks in IndexedDB.
   */
  async importAudioFile(
    projectId: string,
    file: File,
    options?: { now?: number },
  ): Promise<AudioAssetRecord> {
    assertStorageReady();
    if (isSampleProjectId(projectId)) {
      throw new MixoraDatabaseError(
        'SAMPLE_PROTECTED',
        'Sample projects are read-only previews and cannot have audio files added.',
      );
    }

    // 1. Validate format (MP3 / WAV) and file size
    const candidate = validateAudioFileCandidate({
      name: file.name,
      type: file.type,
      size: file.size,
    });
    if (!candidate.valid || !candidate.format || !candidate.normalizedMimeType) {
      throw new MixoraDatabaseError(
        'VALIDATION_ERROR',
        candidate.error ?? `"${file.name}" is not a supported audio file.`,
      );
    }

    // 2. Check browser MIME compatibility
    if (!checkBrowserAudioMimeSupport(candidate.normalizedMimeType)) {
      throw new MixoraDatabaseError(
        'AUDIO_DECODE_FAILED',
        `Your browser does not support decoding ${candidate.format} (${candidate.normalizedMimeType}) audio.`,
      );
    }

    // 3. Read file bytes & verify header magic signature
    let arrayBuffer: ArrayBuffer;
    try {
      arrayBuffer = await file.arrayBuffer();
    } catch (err) {
      throw new MixoraDatabaseError(
        'AUDIO_DECODE_FAILED',
        `Could not read "${file.name}" from disk.`,
        err,
      );
    }

    const headerCheck = verifyAudioHeaderBytes(arrayBuffer, candidate.format);
    if (!headerCheck.valid) {
      throw new MixoraDatabaseError(
        'AUDIO_DECODE_FAILED',
        `"${file.name}": ${headerCheck.error ?? 'Invalid or corrupted audio header.'}`,
      );
    }

    // 4. Compute content fingerprint & check for duplicates in this project
    const fingerprint = await computeAudioFingerprint(file.name, file.size, arrayBuffer);
    const existingAssets = await this.listProjectAssets(projectId);
    const duplicate = existingAssets.find(
      (a) =>
        a.fingerprint === fingerprint ||
        (a.fileName.toLowerCase() === file.name.trim().toLowerCase() && a.byteSize === file.size),
    );
    if (duplicate) {
      throw new MixoraDatabaseError(
        'DUPLICATE_ASSET',
        `"${file.name}" is already in this project's audio library.`,
      );
    }

    // 5. Decode real audio metadata and waveform peaks
    let decoded: DecodedAudioMetadata;
    try {
      decoded = await this.decodeFn(arrayBuffer);
    } catch (err) {
      throw new MixoraDatabaseError(
        'AUDIO_DECODE_FAILED',
        err instanceof Error
          ? `"${file.name}": ${err.message}`
          : `"${file.name}" could not be decoded. The file may be corrupted.`,
        err,
      );
    }

    // 6. Store original audio Blob + metadata + peaks in IndexedDB and touch project updatedAt
    const now = options?.now ?? Date.now();
    const blob = new Blob([arrayBuffer], { type: candidate.normalizedMimeType });

    const assetRecord: AudioAssetRecord = {
      id: createId('ast'),
      projectId,
      fileName: file.name.trim(),
      mimeType: candidate.normalizedMimeType,
      format: candidate.format,
      durationSec: decoded.durationSec,
      sampleRate: decoded.sampleRate,
      channels: decoded.channels,
      byteSize: file.size,
      createdAt: now,
      fingerprint,
      peaks: decoded.peaks,
      detectedBpm: decoded.detectedBpm ?? null,
      bpmConfidence: decoded.bpmConfidence ?? 0,
      manualBpm: null,
      firstBeatOffsetSec: decoded.firstBeatOffsetSec ?? 0,
      blob,
    };

    try {
      await this.database.transaction('rw', this.database.audioAssets, this.database.projects, async () => {
        await this.database.audioAssets.add(assetRecord);
        const project = await this.database.projects.get(projectId);
        if (project) {
          const normalized = normalizeProjectRecord(project);
          await this.database.projects.put({
            ...normalized,
            updatedAt: Math.max(now, normalized.updatedAt + 1),
          });
        }
      });
      return assetRecord;
    } catch (err) {
      throw toDatabaseError(err, `Failed to store "${file.name}" in browser storage.`);
    }
  }

  /**
   * Imports multiple files sequentially (one decode at a time to protect memory)
   * and returns per-file results so valid files succeed even if one file in a batch fails.
   */
  async importAudioFiles(
    projectId: string,
    files: Iterable<File>,
    onProgress?: (current: number, total: number, fileName: string) => void,
  ): Promise<ImportAudioFileResult[]> {
    const list = Array.from(files);
    const results: ImportAudioFileResult[] = [];

    for (let i = 0; i < list.length; i++) {
      const file = list[i]!;
      onProgress?.(i + 1, list.length, file.name);
      try {
        const asset = await this.importAudioFile(projectId, file);
        results.push({
          status: 'imported',
          fileName: file.name,
          asset,
        });
      } catch (err) {
        const dbErr = toDatabaseError(err, `Failed to import "${file.name}".`);
        results.push({
          status: dbErr.code === 'DUPLICATE_ASSET' ? 'duplicate' : 'error',
          fileName: file.name,
          error: dbErr.message,
          errorCode: dbErr.code,
        });
      }
    }

    return results;
  }

  /**
   * Persists a manual BPM correction (or clears it when `manualBpm === null`)
   * and optional first-beat offset for an audio asset in IndexedDB.
   * Never modifies the original stored audio `Blob`.
   */
  async updateAssetBpm(
    projectId: string,
    assetId: string,
    manualBpm: number | null,
    options?: { firstBeatOffsetSec?: number; now?: number },
  ): Promise<AudioAssetRecord> {
    assertStorageReady();
    if (isSampleProjectId(projectId)) {
      throw new MixoraDatabaseError(
        'SAMPLE_PROTECTED',
        'Sample projects are read-only previews.',
      );
    }

    let normalizedManualBpm: number | null = null;
    if (manualBpm !== null) {
      const validationErr = validateManualBpm(manualBpm);
      if (validationErr) {
        throw new MixoraDatabaseError('VALIDATION_ERROR', validationErr);
      }
      normalizedManualBpm = clampBpm(manualBpm);
    }

    const now = options?.now ?? Date.now();
    try {
      return await this.database.transaction('rw', this.database.audioAssets, this.database.projects, async () => {
        const existingAsset = await this.database.audioAssets.get(assetId);
        if (!existingAsset || existingAsset.projectId !== projectId) {
          throw new MixoraDatabaseError('NOT_FOUND', 'Audio file not found in local storage.');
        }

        const nextFirstBeat =
          options?.firstBeatOffsetSec !== undefined &&
          Number.isFinite(options.firstBeatOffsetSec) &&
          options.firstBeatOffsetSec >= 0
            ? Math.round(options.firstBeatOffsetSec * 1000) / 1000
            : (existingAsset.firstBeatOffsetSec ?? 0);

        const updatedAsset: AudioAssetRecord = {
          ...existingAsset,
          manualBpm: normalizedManualBpm,
          firstBeatOffsetSec: nextFirstBeat,
        };
        await this.database.audioAssets.put(updatedAsset);

        const project = await this.database.projects.get(projectId);
        if (project) {
          const normalized = normalizeProjectRecord(project);
          await this.database.projects.put({
            ...normalized,
            updatedAt: Math.max(now, normalized.updatedAt + 1),
          });
        }

        return updatedAsset;
      });
    } catch (err) {
      throw toDatabaseError(err, 'Failed to save BPM update to local storage.');
    }
  }

  /**
   * Removes an audio asset from IndexedDB and cleans up any clips in the parent
   * project that referenced `assetId`, ensuring removing an asset never leaves
   * dangling clip references.
   */
  async removeAudioAsset(projectId: string, assetId: string, now: number = Date.now()): Promise<void> {
    assertStorageReady();
    if (isSampleProjectId(projectId)) {
      throw new MixoraDatabaseError(
        'SAMPLE_PROTECTED',
        'Sample projects are read-only previews.',
      );
    }

    try {
      await this.database.transaction('rw', this.database.audioAssets, this.database.projects, async () => {
        const existingAsset = await this.database.audioAssets.get(assetId);
        if (!existingAsset || existingAsset.projectId !== projectId) {
          throw new MixoraDatabaseError('NOT_FOUND', 'Audio file not found in local storage.');
        }

        await this.database.audioAssets.delete(assetId);

        const project = await this.database.projects.get(projectId);
        if (project) {
          const normalized = normalizeProjectRecord(project);
          const nextClips = { ...normalized.clips };
          for (const [clipId, clip] of Object.entries(nextClips)) {
            if (clip.assetId === assetId) {
              delete nextClips[clipId];
            }
          }
          await this.database.projects.put({
            ...normalized,
            clips: nextClips,
            updatedAt: Math.max(now, normalized.updatedAt + 1),
          });
        }
      });
    } catch (err) {
      throw toDatabaseError(err, 'Failed to remove audio file from local storage.');
    }
  }
}

export const audioAssetService = new AudioAssetService();
