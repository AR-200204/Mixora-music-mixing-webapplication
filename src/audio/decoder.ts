/**
 * Extracts real waveform peak data and audio metadata from a raw audio ArrayBuffer.
 *
 * Designed for low memory consumption:
 * - Decodes one file at a time and immediately closes the temporary `AudioContext`
 *   after computing downsampled peaks, so full uncompressed PCM buffers are not
 *   retained in memory for every file in the library.
 * - WaveSurfer.js can render directly from the extracted `peaks` + `durationSec`
 *   and stream playback from a single active `Blob` Object URL.
 */

import { detectBpmFromAudioBuffer } from '@/audio/bpmDetector';

export const DEFAULT_PEAK_COUNT = 600;

export interface DecodedAudioMetadata {
  durationSec: number;
  sampleRate: number;
  channels: number;
  peaks: number[];
  detectedBpm?: number | null;
  bpmConfidence?: number;
  firstBeatOffsetSec?: number;
}

export interface ChannelBufferLike {
  readonly length: number;
  readonly duration: number;
  readonly sampleRate: number;
  readonly numberOfChannels: number;
  getChannelData(channel: number): Float32Array;
}

/**
 * Computes normalized peak values (`0..1`, rounded to 4 decimal places) across
 * all channels of a decoded audio buffer.
 *
 * This represents the *actual* audio waveform amplitude distribution across the file.
 */
export function computePeaksFromAudioBuffer(
  audioBuffer: ChannelBufferLike,
  bucketCount: number = DEFAULT_PEAK_COUNT,
): number[] {
  const totalSamples = audioBuffer.length;
  const channels = Math.max(1, audioBuffer.numberOfChannels);
  if (totalSamples <= 0 || bucketCount <= 0) {
    return [];
  }

  const actualBuckets = Math.min(bucketCount, totalSamples);
  const samplesPerBucket = totalSamples / actualBuckets;
  const rawPeaks = new Float32Array(actualBuckets);

  const channelDataList: Float32Array[] = [];
  for (let c = 0; c < channels; c++) {
    channelDataList.push(audioBuffer.getChannelData(c));
  }

  // For very long files, stride within each bucket so peak computation remains fast
  // while still sampling thousands of real audio frames across every bucket.
  const maxSamplesPerBucketScan = 512;
  let globalMax = 0;

  for (let b = 0; b < actualBuckets; b++) {
    const start = Math.floor(b * samplesPerBucket);
    const end = Math.min(totalSamples, Math.floor((b + 1) * samplesPerBucket));
    const span = Math.max(1, end - start);
    const stride = Math.max(1, Math.floor(span / maxSamplesPerBucketScan));

    let bucketPeak = 0;
    for (let c = 0; c < channels; c++) {
      const data = channelDataList[c]!;
      for (let i = start; i < end; i += stride) {
        const sample = Math.abs(data[i]!);
        if (sample > bucketPeak) {
          bucketPeak = sample;
        }
      }
    }

    rawPeaks[b] = bucketPeak;
    if (bucketPeak > globalMax) {
      globalMax = bucketPeak;
    }
  }

  // Normalize relative to the maximum amplitude (unless the file is pure digital silence)
  const normFactor = globalMax > 0.0001 ? 1 / globalMax : 1;
  const out: number[] = new Array(actualBuckets);
  for (let b = 0; b < actualBuckets; b++) {
    const normalized = Math.min(1, rawPeaks[b]! * normFactor);
    out[b] = Math.round(normalized * 10000) / 10000;
  }

  return out;
}

/**
 * Decodes an audio `ArrayBuffer` using the browser's Web Audio API (`decodeAudioData`),
 * extracts real metadata and downsampled waveform peaks, and immediately releases
 * the temporary `AudioContext` and full PCM buffer.
 */
export async function decodeAudioMetadataAndPeaks(
  arrayBuffer: ArrayBuffer,
  bucketCount: number = DEFAULT_PEAK_COUNT,
): Promise<DecodedAudioMetadata> {
  const AudioCtx =
    typeof window !== 'undefined'
      ? window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      : undefined;

  if (!AudioCtx) {
    throw new Error('Web Audio API is not supported in this browser environment.');
  }

  const ctx = new AudioCtx();
  try {
    // Clone slice because decodeAudioData detaches the passed ArrayBuffer
    const bufferCopy = arrayBuffer.slice(0);
    const decoded = await ctx.decodeAudioData(bufferCopy);

    if (!decoded || !Number.isFinite(decoded.duration) || decoded.duration <= 0) {
      throw new Error('The audio file decoded with zero duration.');
    }

    const peaks = computePeaksFromAudioBuffer(decoded, bucketCount);
    const bpmResult = detectBpmFromAudioBuffer(decoded);

    return {
      durationSec: decoded.duration,
      sampleRate: decoded.sampleRate,
      channels: decoded.numberOfChannels,
      peaks,
      detectedBpm: bpmResult.detectedBpm,
      bpmConfidence: bpmResult.confidence,
      firstBeatOffsetSec: bpmResult.firstBeatOffsetSec,
    };
  } catch (err) {
    const detail = err instanceof Error && err.message ? err.message : 'Unable to decode audio stream.';
    throw new Error(
      `Browser could not decode this audio file (${detail}). The file may be corrupted or encoded with an unsupported codec.`,
    );
  } finally {
    try {
      await ctx.close();
    } catch {
      // Ignore context close errors
    }
  }
}
