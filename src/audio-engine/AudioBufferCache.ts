import type { AssetBlobLoader } from './types';
import {
  baseAssetIdFromCacheKey,
  stretchAudioBufferWsolaAsync,
  stretchedBufferCacheKey,
} from '@/audio/timeStretch';
import { clampTempoRatio } from '@/lib/beatGrid';

/** Default decoded-audio memory budget (~700 MB of 32-bit float PCM). */
export const DEFAULT_MAX_CACHE_BYTES = 700 * 1024 * 1024;

export type AssetLoadErrorCode = 'MISSING' | 'DECODE_FAILED' | 'NO_CONTEXT';

export class AssetLoadError extends Error {
  constructor(
    readonly assetId: string,
    readonly code: AssetLoadErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AssetLoadError';
  }
}

interface CacheEntry {
  buffer: AudioBuffer;
  bytes: number;
  lastUsed: number;
}

export interface BufferCacheOptions {
  loadBlob: AssetBlobLoader;
  maxBytes?: number;
  /** Optional hook notified whenever background WSOLA stretching starts or finishes. */
  onStretchingChange?: (isStretching: boolean) => void;
}

/** Approximate memory used by a decoded buffer (Float32 per sample per channel). */
export function estimateBufferBytes(buffer: Pick<AudioBuffer, 'length' | 'numberOfChannels'>): number {
  return buffer.length * buffer.numberOfChannels * 4;
}

/**
 * Decoded AudioBuffer cache.
 *
 * - Decodes lazily, only when the scheduler needs an asset.
 * - De-duplicates concurrent requests (one decode per asset at a time).
 * - Remembers failures so a corrupted/missing asset isn't retried every tick.
 * - Evicts least-recently-used buffers that the project no longer references,
 *   and keeps total decoded memory under a budget.
 */
export class AudioBufferCache {
  private readonly loadBlob: AssetBlobLoader;
  private readonly maxBytes: number;
  private readonly onStretchingChange?: (isStretching: boolean) => void;
  private context: BaseAudioContext | null = null;
  private readonly entries = new Map<string, CacheEntry>();
  private readonly inflight = new Map<string, Promise<AudioBuffer>>();
  private readonly inflightStretchKeys = new Set<string>();
  private readonly failures = new Map<string, AssetLoadError>();
  private pinned = new Set<string>();
  private generation = 0;
  private useCounter = 0;
  decodeCount = 0;
  stretchCount = 0;

  constructor(options: BufferCacheOptions) {
    this.loadBlob = options.loadBlob;
    this.maxBytes = options.maxBytes ?? DEFAULT_MAX_CACHE_BYTES;
    this.onStretchingChange = options.onStretchingChange;
  }

  setContext(context: BaseAudioContext | null): void {
    if (context !== this.context) {
      // Buffers are context-independent in practice, but a new context means a new session.
      this.context = context;
    }
  }

  /** Returns a cached buffer (and marks it recently used), or undefined. */
  get(assetId: string): AudioBuffer | undefined {
    const entry = this.entries.get(assetId);
    if (!entry) return undefined;
    entry.lastUsed = ++this.useCounter;
    return entry.buffer;
  }

  has(assetId: string): boolean {
    return this.entries.has(assetId);
  }

  isLoading(assetId: string): boolean {
    return this.inflight.has(assetId);
  }

  isStretching(): boolean {
    return this.inflightStretchKeys.size > 0;
  }

  /** Returns a cached WSOLA-stretched buffer for `(assetId, tempoRatio)` if ready. */
  getStretched(assetId: string, tempoRatio: number): AudioBuffer | undefined {
    const ratio = clampTempoRatio(tempoRatio);
    if (Math.abs(ratio - 1) < 1e-4) return this.get(assetId);
    return this.get(stretchedBufferCacheKey(assetId, ratio));
  }

  /**
   * Loads the base audio buffer and produces (or returns cached) a WSOLA
   * pitch-preserving time-stretched AudioBuffer. Counted inside `maxBytes`.
   */
  loadStretched(assetId: string, tempoRatio: number): Promise<AudioBuffer> {
    const ratio = clampTempoRatio(tempoRatio);
    if (Math.abs(ratio - 1) < 1e-4) return this.load(assetId);

    const key = stretchedBufferCacheKey(assetId, ratio);
    const cached = this.get(key);
    if (cached) return Promise.resolve(cached);
    const failure = this.failures.get(assetId);
    if (failure) return Promise.reject(failure);
    const existing = this.inflight.get(key);
    if (existing) return existing;

    const generation = this.generation;
    const wasStretching = this.inflightStretchKeys.size > 0;
    this.inflightStretchKeys.add(key);
    if (!wasStretching) this.onStretchingChange?.(true);

    const promise = this.load(assetId)
      .then(async (baseBuffer) => {
        const ctx = this.context;
        if (!ctx) {
          throw new AssetLoadError(assetId, 'NO_CONTEXT', 'Audio engine is not initialised.');
        }
        this.stretchCount++;
        const stretched = await stretchAudioBufferWsolaAsync(ctx, baseBuffer, ratio);
        if (generation === this.generation) {
          this.entries.set(key, {
            buffer: stretched,
            bytes: estimateBufferBytes(stretched),
            lastUsed: ++this.useCounter,
          });
          this.enforceBudget(key);
        }
        return stretched;
      })
      .finally(() => {
        if (this.inflight.get(key) === promise) this.inflight.delete(key);
        this.inflightStretchKeys.delete(key);
        if (this.inflightStretchKeys.size === 0) this.onStretchingChange?.(false);
      });

    this.inflight.set(key, promise);
    return promise;
  }

  getFailure(assetId: string): AssetLoadError | undefined {
    return this.failures.get(assetId);
  }

  /** Clears a remembered failure so the asset can be retried. */
  clearFailure(assetId: string): void {
    this.failures.delete(assetId);
  }

  pendingLoads(): string[] {
    return [...this.inflight.keys()];
  }

  /**
   * Loads and decodes an asset (or returns the cached buffer). Concurrent
   * calls for the same asset share one decode.
   */
  load(assetId: string): Promise<AudioBuffer> {
    const cached = this.get(assetId);
    if (cached) return Promise.resolve(cached);
    const failure = this.failures.get(assetId);
    if (failure) return Promise.reject(failure);
    const existing = this.inflight.get(assetId);
    if (existing) return existing;

    const generation = this.generation;
    const promise = this.decode(assetId)
      .then((buffer) => {
        if (generation === this.generation) {
          this.entries.set(assetId, {
            buffer,
            bytes: estimateBufferBytes(buffer),
            lastUsed: ++this.useCounter,
          });
          this.enforceBudget(assetId);
        }
        return buffer;
      })
      .catch((err: unknown) => {
        const loadErr =
          err instanceof AssetLoadError
            ? err
            : new AssetLoadError(assetId, 'DECODE_FAILED', err instanceof Error ? err.message : String(err));
        if (generation === this.generation) this.failures.set(assetId, loadErr);
        throw loadErr;
      })
      .finally(() => {
        if (this.inflight.get(assetId) === promise) this.inflight.delete(assetId);
      });

    this.inflight.set(assetId, promise);
    return promise;
  }

  /**
   * Declares which assets (and stretched buffer keys) the current project
   * references. Unreferenced raw and stretched buffers are released immediately.
   */
  setReferencedAssets(assetOrStretchKeys: Iterable<string>): void {
    const nextPinned = new Set<string>();
    for (const key of assetOrStretchKeys) {
      nextPinned.add(key);
      nextPinned.add(baseAssetIdFromCacheKey(key));
    }
    this.pinned = nextPinned;
    for (const id of [...this.entries.keys()]) {
      if (!this.pinned.has(id)) this.entries.delete(id);
    }
    for (const id of [...this.failures.keys()]) {
      if (!this.pinned.has(id)) this.failures.delete(id);
    }
  }

  delete(assetId: string): void {
    for (const key of [...this.entries.keys()]) {
      if (key === assetId || baseAssetIdFromCacheKey(key) === assetId) {
        this.entries.delete(key);
      }
    }
    this.failures.delete(assetId);
  }

  clear(): void {
    this.generation++;
    this.entries.clear();
    this.inflight.clear();
    const hadStretching = this.inflightStretchKeys.size > 0;
    this.inflightStretchKeys.clear();
    if (hadStretching) this.onStretchingChange?.(false);
    this.failures.clear();
  }

  stats(): { count: number; bytes: number } {
    let bytes = 0;
    for (const entry of this.entries.values()) bytes += entry.bytes;
    return { count: this.entries.size, bytes };
  }

  private async decode(assetId: string): Promise<AudioBuffer> {
    const ctx = this.context;
    if (!ctx) throw new AssetLoadError(assetId, 'NO_CONTEXT', 'Audio engine is not initialised.');

    let blob: Blob | null | undefined;
    try {
      blob = await this.loadBlob(assetId);
    } catch (err) {
      throw new AssetLoadError(
        assetId,
        'MISSING',
        `Audio file could not be read from storage (${err instanceof Error ? err.message : String(err)}).`,
      );
    }
    if (!blob || blob.size === 0) {
      throw new AssetLoadError(assetId, 'MISSING', 'Audio file is missing from this project’s storage.');
    }

    let arrayBuffer: ArrayBuffer;
    try {
      arrayBuffer = await blob.arrayBuffer();
    } catch {
      throw new AssetLoadError(assetId, 'MISSING', 'Audio file data could not be read.');
    }

    try {
      this.decodeCount++;
      return await ctx.decodeAudioData(arrayBuffer);
    } catch (err) {
      throw new AssetLoadError(
        assetId,
        'DECODE_FAILED',
        `Audio file could not be decoded — it may be corrupted (${err instanceof Error ? err.message : 'decode error'}).`,
      );
    }
  }

  private enforceBudget(justAdded: string): void {
    let { bytes } = this.stats();
    if (bytes <= this.maxBytes) return;
    // Evict least-recently-used, unreferenced buffers first, then referenced ones (never the one just added).
    const candidates = [...this.entries.entries()]
      .filter(([id]) => id !== justAdded)
      .sort(([idA, a], [idB, b]) => {
        const pinA = this.pinned.has(idA) ? 1 : 0;
        const pinB = this.pinned.has(idB) ? 1 : 0;
        return pinA - pinB || a.lastUsed - b.lastUsed;
      });
    for (const [id, entry] of candidates) {
      if (bytes <= this.maxBytes) break;
      this.entries.delete(id);
      bytes -= entry.bytes;
    }
  }
}
