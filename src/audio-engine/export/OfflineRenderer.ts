import type { EffectSpec, ProjectClip, ProjectRecord } from '@/types/project';
import type { ChannelBufferLike } from '@/audio/decoder';
import { stretchAudioBufferWsolaAsync, stretchedBufferCacheKey } from '@/audio/timeStretch';
import { getClipPreservePitch, getClipTempoRatio, isClipTempoStretched } from '@/lib/beatGrid';
import { ClipNode } from '@/audio-engine/ClipNode';
import { TrackNode } from '@/audio-engine/TrackNode';
import { EffectChain } from '@/audio-engine/effects/EffectChain';
import { normalizeEffectChainSpecs } from '@/audio-engine/effects/effectDefaults';
import {
  clampGain,
  computeClipPlayback,
  computeTimelineDuration,
  resolveTrackGains,
} from '@/audio-engine/mixMath';
import type { AssetBlobLoader } from '@/audio-engine/types';
import type { ExportChannelCount, ExportSampleRate } from './types';

export interface OfflineContextLike extends BaseAudioContext {
  startRendering(): Promise<ChannelBufferLike>;
}

export type OfflineContextFactory = (
  numberOfChannels: number,
  length: number,
  sampleRate: number,
) => OfflineContextLike;

export interface OfflineRenderOptions {
  project: ProjectRecord;
  loadAssetBlob: AssetBlobLoader;
  sampleRate?: ExportSampleRate;
  channels?: ExportChannelCount;
  /** Optional custom OfflineAudioContext factory (used in unit tests). */
  createOfflineContext?: OfflineContextFactory;
  /** Optional existing decoded buffer lookup to avoid re-decoding cached buffers. */
  getCachedBuffer?: (assetId: string) => AudioBuffer | undefined;
  /** If true (default), throws when any referenced audio asset is missing or fails to decode. */
  strictAssets?: boolean;
  signal?: AbortSignal;
  onProgress?: (stage: 'loading-assets' | 'rendering-mix', fraction: number, message: string) => void;
}

export interface OfflineRenderOutput {
  renderedBuffer: ChannelBufferLike;
  durationSec: number;
  clipEndSec: number;
  effectTailSec: number;
  sampleRate: ExportSampleRate;
  channels: ExportChannelCount;
}

function defaultCreateOfflineContext(
  numberOfChannels: number,
  length: number,
  sampleRate: number,
): OfflineContextLike {
  const Ctor =
    typeof window !== 'undefined'
      ? window.OfflineAudioContext ||
        (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
          .webkitOfflineAudioContext
      : undefined;
  if (!Ctor) {
    throw new Error('OfflineAudioContext is not supported in this browser environment.');
  }
  return new Ctor(numberOfChannels, length, sampleRate);
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const err = new Error('Export was cancelled by the user.');
    err.name = 'AbortError';
    throw err;
  }
}

/**
 * Computes additional render tail time (seconds) needed when Reverb or Delay
 * is enabled on any audible track or on the master bus, so echo/reverb tails
 * are not abruptly cut off at the end of the last clip.
 */
export function computeEffectTailSec(project: ProjectRecord): number {
  const trackGains = resolveTrackGains(project.tracks);

  const chainTail = (effects: readonly EffectSpec[] | undefined): number => {
    const [, reverbSpec, delaySpec] = normalizeEffectChainSpecs(effects);
    let tail = 0;
    if (reverbSpec.enabled && reverbSpec.params.mix > 0.001) {
      tail = Math.max(tail, reverbSpec.params.preDelay + reverbSpec.params.decay * 0.65);
    }
    if (delaySpec.enabled && delaySpec.params.mix > 0.001) {
      // Number of audible repeats scales with feedback
      const repeats = delaySpec.params.feedback > 0.01
        ? Math.min(8, Math.ceil(Math.log(0.02) / Math.log(delaySpec.params.feedback)))
        : 1;
      tail = Math.max(tail, delaySpec.params.time * repeats);
    }
    return tail;
  };

  let maxTrackTail = 0;
  for (const track of project.tracks) {
    if ((trackGains.get(track.id) ?? 0) <= 0) continue;
    const hasClips = Object.values(project.clips).some((c) => c.trackId === track.id && c.duration > 0);
    if (!hasClips) continue;
    maxTrackTail = Math.max(maxTrackTail, chainTail(track.effects));
  }

  const masterTail = chainTail(project.master.effects);
  return Math.min(8.0, Math.round((maxTrackTail + masterTail) * 1000) / 1000);
}

/**
 * Dedicated Offline Audio Renderer for Mixora (Milestone M6).
 *
 * Builds the **exact same Web Audio signal graph** used by `AudioEngine`:
 *   `ClipNode (source + offset + duration + clip gain + fadeIn/fadeOut/crossfade)`
 *     -> `TrackNode (EffectChain [EQ -> Delay -> Reverb] + track volume/mute/solo)`
 *     -> `Master EffectChain [EQ -> Delay -> Reverb]`
 *     -> `Master Gain`
 *     -> `OfflineAudioContext.destination`
 *
 * Never modifies original project clips or audio assets, and always cleans up
 * temporary nodes after rendering completes or is aborted.
 */
export async function renderProjectOffline(
  options: OfflineRenderOptions,
): Promise<OfflineRenderOutput> {
  const { project, loadAssetBlob, signal } = options;
  throwIfAborted(signal);

  const sampleRate: ExportSampleRate = options.sampleRate ?? project.sampleRate ?? 44100;
  const channels: ExportChannelCount = options.channels ?? 2;
  const strictAssets = options.strictAssets ?? true;

  const clips: ProjectClip[] = Object.values(project.clips).filter((c) => c.duration > 0);
  if (clips.length === 0) {
    throw new Error('Cannot export an empty timeline. Add at least one audio clip to a track first.');
  }

  const clipEndSec = computeTimelineDuration(clips);
  if (clipEndSec <= 0) {
    throw new Error('Project timeline has zero duration.');
  }

  const effectTailSec = computeEffectTailSec(project);
  const totalDurationSec = clipEndSec + effectTailSec;
  const totalFrames = Math.max(1, Math.ceil(totalDurationSec * sampleRate));

  const createOffline = options.createOfflineContext ?? defaultCreateOfflineContext;
  const offlineCtx = createOffline(channels, totalFrames, sampleRate);

  // 1. Decode all unique assets referenced by timeline clips
  const uniqueAssetIds = [...new Set(clips.map((c) => c.assetId))];
  const decodedBuffers = new Map<string, AudioBuffer>();

  for (let i = 0; i < uniqueAssetIds.length; i++) {
    throwIfAborted(signal);
    const assetId = uniqueAssetIds[i]!;
    options.onProgress?.(
      'loading-assets',
      uniqueAssetIds.length > 0 ? i / uniqueAssetIds.length : 0,
      `Loading & decoding audio asset ${i + 1} of ${uniqueAssetIds.length}…`,
    );

    const cached = options.getCachedBuffer?.(assetId);
    if (cached) {
      decodedBuffers.set(assetId, cached);
      continue;
    }

    const blob = await loadAssetBlob(assetId);
    if (!blob || blob.size === 0) {
      if (strictAssets) {
        throw new Error(`Audio file for asset "${assetId}" is missing from browser storage.`);
      }
      continue;
    }

    let arrayBuffer: ArrayBuffer;
    try {
      arrayBuffer = await blob.arrayBuffer();
    } catch {
      if (strictAssets) {
        throw new Error(`Could not read audio data for asset "${assetId}".`);
      }
      continue;
    }

    try {
      const decoded = await offlineCtx.decodeAudioData(arrayBuffer);
      decodedBuffers.set(assetId, decoded);
    } catch (err) {
      if (strictAssets) {
        throw new Error(
          `Could not decode audio asset "${assetId}" (${err instanceof Error ? err.message : 'corrupted audio'}).`,
        );
      }
    }
  }

  throwIfAborted(signal);
  options.onProgress?.('loading-assets', 1, 'All audio assets decoded.');

  // 2. Build Master Bus & Track Nodes using the exact same classes as AudioEngine
  const masterEffectChain = new EffectChain(offlineCtx, project.master.effects);
  const masterGain = offlineCtx.createGain();
  masterGain.gain.value = clampGain(project.master.volume);

  masterEffectChain.output.connect(masterGain);
  masterGain.connect(offlineCtx.destination);

  const trackGains = resolveTrackGains(project.tracks);
  const trackNodes = new Map<string, TrackNode>();

  for (const track of project.tracks) {
    const effectiveGain = trackGains.get(track.id) ?? 0;
    const trackNode = new TrackNode(
      offlineCtx,
      track.id,
      masterEffectChain.input,
      effectiveGain,
      track.effects,
      track.pan,
    );
    trackNodes.set(track.id, trackNode);
  }

  // 2.5. Prepare WSOLA pitch-preserving stretched buffers for any tempo-matched clips
  // (deduplicated per asset + tempoRatio so playback and offline export match identically)
  const stretchedBuffers = new Map<string, AudioBuffer>();
  const uniqueStretchRequests = new Map<string, { assetId: string; ratio: number }>();
  for (const clip of clips) {
    if (isClipTempoStretched(clip) && getClipPreservePitch(clip)) {
      const ratio = getClipTempoRatio(clip);
      const key = stretchedBufferCacheKey(clip.assetId, ratio);
      if (!uniqueStretchRequests.has(key)) {
        uniqueStretchRequests.set(key, { assetId: clip.assetId, ratio });
      }
    }
  }

  let stretchIdx = 0;
  const stretchTotal = uniqueStretchRequests.size;
  for (const [key, req] of uniqueStretchRequests.entries()) {
    throwIfAborted(signal);
    const baseBuffer = decodedBuffers.get(req.assetId);
    if (!baseBuffer) continue;
    options.onProgress?.(
      'rendering-mix',
      stretchTotal > 0 ? (stretchIdx / stretchTotal) * 0.2 : 0.05,
      `Time-stretching audio clip ${stretchIdx + 1} of ${stretchTotal} (${req.ratio.toFixed(2)}×)…`,
    );
    const stretched = await stretchAudioBufferWsolaAsync(offlineCtx, baseBuffer, req.ratio, {
      signal,
    });
    stretchedBuffers.set(key, stretched);
    stretchIdx++;
  }

  // 3. Schedule every ClipNode onto its TrackNode at its timeline start position
  const createdVoices: ClipNode[] = [];
  for (const clip of clips) {
    const needsWsola = isClipTempoStretched(clip) && getClipPreservePitch(clip);
    const buffer = needsWsola
      ? stretchedBuffers.get(stretchedBufferCacheKey(clip.assetId, getClipTempoRatio(clip)))
      : decodedBuffers.get(clip.assetId);
    const trackNode = trackNodes.get(clip.trackId);
    if (!buffer || !trackNode) continue;

    const plan = computeClipPlayback(clip, clip.start, buffer.duration);
    if (!plan || plan.playDuration <= 0.0005) continue;

    const voice = new ClipNode(
      offlineCtx,
      buffer,
      trackNode.input,
      clip,
      plan,
      Math.max(0, clip.start),
      () => undefined,
    );
    createdVoices.push(voice);
  }

  // 4. Execute offline mixdown rendering
  throwIfAborted(signal);
  options.onProgress?.('rendering-mix', 0.25, 'Rendering multi-track mix and effects…');

  try {
    const renderedBuffer = await offlineCtx.startRendering();
    throwIfAborted(signal);
    options.onProgress?.('rendering-mix', 1, 'Mix rendering complete.');

    return {
      renderedBuffer,
      durationSec: renderedBuffer.duration,
      clipEndSec,
      effectTailSec,
      sampleRate,
      channels,
    };
  } finally {
    // 5. Clean up all temporary nodes and decoded buffer references
    for (const voice of createdVoices) {
      voice.dispose();
    }
    for (const trackNode of trackNodes.values()) {
      trackNode.dispose();
    }
    masterEffectChain.dispose();
    try {
      masterGain.disconnect();
    } catch {
      /* ignore */
    }
    decodedBuffers.clear();
    stretchedBuffers.clear();
  }
}
