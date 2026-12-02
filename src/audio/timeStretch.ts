import { clampTempoRatio } from '@/lib/beatGrid';

/**
 * Pure-TypeScript WSOLA (Waveform Similarity Overlap-Add) pitch-preserving
 * time-stretching engine (Milestone M8.4).
 *
 * Key properties:
 * - Zero external dependencies; works identically in realtime Web Audio playback
 *   and `OfflineAudioContext` WAV/MP3 export.
 * - Preserves original musical pitch by copying intact ~40 ms grains at the
 *   original sample rate and aligning phase via normalized cross-correlation
 *   against the natural continuation of the previous grain (Verhelst & Roelands).
 * - Stereo phase coherent: finds the optimal analysis offset on a mono mixdown
 *   and applies the exact same offset to all channels simultaneously.
 * - Uses 50% overlapping Hann windows (exact COLA) with boundary weight
 *   normalization so there are no clicks or amplitude ripples.
 * - Supports async chunked execution (`stretchAudioBufferWsolaAsync`) so long
 *   stereo songs never block the browser UI thread.
 */

export interface WsolaOptions {
  /** Abort signal to cancel stretching mid-flight. */
  signal?: AbortSignal;
  /** Optional progress callback receiving `0..1`. */
  onProgress?: (fraction: number) => void;
  /** Wall-clock time slice (ms) between event-loop yields in async mode. Default 18 ms. */
  yieldIntervalMs?: number;
}

/**
 * Canonical cache key for a WSOLA-stretched buffer inside `AudioBufferCache`.
 */
export function stretchedBufferCacheKey(assetId: string, tempoRatio: number): string {
  const ratio = clampTempoRatio(tempoRatio);
  return `${assetId}@wsola:${ratio.toFixed(4)}`;
}

/**
 * Extracts the base `assetId` from either a raw assetId or a stretched cache key.
 */
export function baseAssetIdFromCacheKey(key: string): string {
  const idx = key.indexOf('@wsola:');
  return idx === -1 ? key : key.slice(0, idx);
}

function buildHannWindow(size: number): Float32Array {
  const win = new Float32Array(size);
  const denom = size;
  for (let i = 0; i < size; i++) {
    win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / denom));
  }
  return win;
}

function buildMonoGuide(channels: readonly Float32Array[], length: number): Float32Array {
  if (channels.length === 1) return channels[0]!;
  const mono = new Float32Array(length);
  const invCh = 1 / channels.length;
  for (let c = 0; c < channels.length; c++) {
    const ch = channels[c]!;
    for (let i = 0; i < length; i++) {
      mono[i]! += ch[i]! * invCh;
    }
  }
  return mono;
}

/**
 * Finds the analysis start index near `nominalPos` whose waveform best matches
 * the natural continuation `naturalPos` of the previously placed grain.
 */
function findBestAnalysisOffset(
  mono: Float32Array,
  nominalPos: number,
  naturalPos: number,
  windowSize: number,
  searchRadius: number,
  stride: number,
): number {
  const maxStart = mono.length - windowSize;
  if (maxStart <= 0) return 0;

  const minCand = Math.max(0, nominalPos - searchRadius);
  const maxCand = Math.min(maxStart, nominalPos + searchRadius);
  const clampedNatural = Math.max(0, Math.min(maxStart, naturalPos));

  if (minCand >= maxCand) return minCand;

  // Compute reference energy of the natural continuation window
  const corrLen = Math.min(windowSize, mono.length - clampedNatural);
  if (corrLen < 16) return Math.max(0, Math.min(maxStart, nominalPos));

  let refEnergy = 0;
  for (let i = 0; i < corrLen; i += stride) {
    const s = mono[clampedNatural + i]!;
    refEnergy += s * s;
  }

  // In silent regions, skip correlation and stay at nominal position
  if (refEnergy < 1e-9) {
    return Math.max(0, Math.min(maxStart, nominalPos));
  }

  let bestPos = Math.max(minCand, Math.min(maxCand, nominalPos));
  let bestScore = -Infinity;

  // Coarse search step of 2 samples, followed by fine ±2 refinement
  const coarseStep = stride >= 2 ? 2 : 1;

  const evaluateCandidate = (cand: number): number => {
    let dot = 0;
    let candEnergy = 0;
    for (let i = 0; i < corrLen; i += stride) {
      const a = mono[clampedNatural + i]!;
      const b = mono[cand + i]!;
      dot += a * b;
      candEnergy += b * b;
    }
    if (candEnergy < 1e-9) return 0;
    return dot / Math.sqrt(refEnergy * candEnergy);
  };

  for (let cand = minCand; cand <= maxCand; cand += coarseStep) {
    const score = evaluateCandidate(cand);
    if (score > bestScore) {
      bestScore = score;
      bestPos = cand;
    }
  }

  if (coarseStep > 1) {
    const refineStart = Math.max(minCand, bestPos - coarseStep);
    const refineEnd = Math.min(maxCand, bestPos + coarseStep);
    for (let cand = refineStart; cand <= refineEnd; cand++) {
      const score = evaluateCandidate(cand);
      if (score > bestScore) {
        bestScore = score;
        bestPos = cand;
      }
    }
  }

  return bestPos;
}

function prepareWsolaState(
  channels: readonly Float32Array[],
  sampleRate: number,
  tempoRatio: number,
) {
  const ratio = clampTempoRatio(tempoRatio);
  const inputLength = channels[0]?.length ?? 0;
  const numChannels = channels.length;
  const outputLength = Math.max(1, Math.round(inputLength / ratio));

  // ~40 ms analysis/synthesis window (even integer, clamped to safe bounds)
  const rawWin = Math.round(0.04 * sampleRate);
  const evenWin = rawWin % 2 === 0 ? rawWin : rawWin + 1;
  const windowSize = Math.max(256, Math.min(4096, Math.min(evenWin, inputLength)));
  const synthesisHop = Math.max(64, windowSize >> 1);
  const searchRadius = Math.max(32, Math.round(0.012 * sampleRate));
  const corrStride = sampleRate >= 32000 ? 2 : 1;

  const win = buildHannWindow(windowSize);
  const mono = buildMonoGuide(channels, inputLength);

  const outputs: Float32Array[] = [];
  for (let c = 0; c < numChannels; c++) {
    outputs.push(new Float32Array(outputLength));
  }
  const weightSum = new Float32Array(outputLength);

  return {
    ratio,
    inputLength,
    numChannels,
    outputLength,
    windowSize,
    synthesisHop,
    searchRadius,
    corrStride,
    win,
    mono,
    outputs,
    weightSum,
  };
}

function finalizeWsolaOutputs(outputs: Float32Array[], weightSum: Float32Array): void {
  const len = weightSum.length;
  for (let i = 0; i < len; i++) {
    const w = weightSum[i]!;
    if (w > 1e-5 && Math.abs(w - 1) > 1e-4) {
      const invW = 1 / w;
      for (let c = 0; c < outputs.length; c++) {
        outputs[c]![i]! *= invW;
      }
    }
  }
}

/**
 * Synchronous pure-TypeScript WSOLA time stretch on raw channel Float32Arrays.
 * Ideal for unit tests and short clips.
 */
export function stretchChannelDataWsola(
  channels: readonly Float32Array[],
  sampleRate: number,
  tempoRatio: number,
): Float32Array[] {
  const ratio = clampTempoRatio(tempoRatio);
  if (channels.length === 0) return [];
  const inputLength = channels[0]!.length;
  if (inputLength === 0 || Math.abs(ratio - 1) < 1e-4) {
    return channels.map((ch) => new Float32Array(ch));
  }

  const state = prepareWsolaState(channels, sampleRate, ratio);
  const {
    outputLength,
    windowSize,
    synthesisHop,
    searchRadius,
    corrStride,
    win,
    mono,
    outputs,
    weightSum,
  } = state;

  let prevAnalysisPos = 0;
  let frameIndex = 0;

  for (let outPos = 0; outPos < outputLength; outPos += synthesisHop) {
    const nominalPos = Math.round(outPos * ratio);
    const analysisPos =
      frameIndex === 0
        ? 0
        : findBestAnalysisOffset(
            mono,
            nominalPos,
            prevAnalysisPos + synthesisHop,
            windowSize,
            searchRadius,
            corrStride,
          );

    const copyLen = Math.min(windowSize, inputLength - analysisPos, outputLength - outPos);
    for (let i = 0; i < copyLen; i++) {
      const w = win[i]!;
      const outIdx = outPos + i;
      const inIdx = analysisPos + i;
      weightSum[outIdx]! += w;
      for (let c = 0; c < outputs.length; c++) {
        outputs[c]![outIdx]! += channels[c]![inIdx]! * w;
      }
    }

    prevAnalysisPos = analysisPos;
    frameIndex++;
  }

  finalizeWsolaOutputs(outputs, weightSum);
  return outputs;
}

function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/**
 * Non-blocking asynchronous WSOLA time stretch of an `AudioBuffer`.
 * Yields periodically to the browser event loop so long stereo songs never
 * freeze the UI, and returns a newly allocated `AudioBuffer` on `ctx` without
 * modifying `sourceBuffer`.
 */
export async function stretchAudioBufferWsolaAsync(
  ctx: BaseAudioContext,
  sourceBuffer: AudioBuffer,
  tempoRatio: number,
  options?: WsolaOptions,
): Promise<AudioBuffer> {
  const ratio = clampTempoRatio(tempoRatio);
  if (Math.abs(ratio - 1) < 1e-4) {
    return sourceBuffer;
  }

  const numChannels = sourceBuffer.numberOfChannels;
  const sampleRate = sourceBuffer.sampleRate;
  const channels: Float32Array[] = [];
  for (let c = 0; c < numChannels; c++) {
    channels.push(sourceBuffer.getChannelData(c));
  }

  const state = prepareWsolaState(channels, sampleRate, ratio);
  const {
    inputLength,
    outputLength,
    windowSize,
    synthesisHop,
    searchRadius,
    corrStride,
    win,
    mono,
    outputs,
    weightSum,
  } = state;

  const yieldIntervalMs = options?.yieldIntervalMs ?? 18;
  let lastYield = typeof performance !== 'undefined' ? performance.now() : Date.now();
  let prevAnalysisPos = 0;
  let frameIndex = 0;

  for (let outPos = 0; outPos < outputLength; outPos += synthesisHop) {
    if (options?.signal?.aborted) {
      const err = new Error('Time stretching was cancelled.');
      err.name = 'AbortError';
      throw err;
    }

    const nominalPos = Math.round(outPos * ratio);
    const analysisPos =
      frameIndex === 0
        ? 0
        : findBestAnalysisOffset(
            mono,
            nominalPos,
            prevAnalysisPos + synthesisHop,
            windowSize,
            searchRadius,
            corrStride,
          );

    const copyLen = Math.min(windowSize, inputLength - analysisPos, outputLength - outPos);
    for (let i = 0; i < copyLen; i++) {
      const w = win[i]!;
      const outIdx = outPos + i;
      const inIdx = analysisPos + i;
      weightSum[outIdx]! += w;
      for (let c = 0; c < numChannels; c++) {
        outputs[c]![outIdx]! += channels[c]![inIdx]! * w;
      }
    }

    prevAnalysisPos = analysisPos;
    frameIndex++;

    // Periodically yield so UI animations and controls stay responsive
    if (frameIndex % 16 === 0) {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (now - lastYield >= yieldIntervalMs) {
        options?.onProgress?.(Math.min(0.99, outPos / outputLength));
        await yieldToMainThread();
        lastYield = typeof performance !== 'undefined' ? performance.now() : Date.now();
      }
    }
  }

  finalizeWsolaOutputs(outputs, weightSum);

  const stretched = ctx.createBuffer(numChannels, outputLength, sampleRate);
  for (let c = 0; c < numChannels; c++) {
    const dest = stretched.getChannelData(c);
    dest.set(outputs[c]!);
  }
  options?.onProgress?.(1);
  return stretched;
}
