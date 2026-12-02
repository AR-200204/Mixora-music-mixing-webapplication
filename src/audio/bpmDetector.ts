import type { ChannelBufferLike } from '@/audio/decoder';
import type { AudioAssetRecord } from '@/types/project';

export const MIN_BPM = 40;
export const MAX_BPM = 240;

/** Detection search window bounds (musical range for automatic detection). */
const DETECT_MIN_BPM = 65;
const DETECT_MAX_BPM = 185;

/** Minimum autocorrelation confidence required to report an automatic BPM. */
const MIN_CONFIDENCE_THRESHOLD = 0.22;

export interface BpmDetectionResult {
  /** Detected tempo in BPM (rounded to 1 decimal place), or null if inconclusive/silent. */
  detectedBpm: number | null;
  /** Normalized confidence score in [0, 1]. */
  confidence: number;
  /** Estimated timestamp (seconds) of the first strong beat in the audio file. */
  firstBeatOffsetSec: number;
}

/** Clamps a BPM value into the valid [40, 240] range rounded to 1 decimal place. */
export function clampBpm(bpm: number): number {
  if (!Number.isFinite(bpm)) return 120;
  const clamped = Math.max(MIN_BPM, Math.min(MAX_BPM, bpm));
  return Math.round(clamped * 10) / 10;
}

/** Validates a user-entered manual BPM value. Returns an error message or undefined if valid. */
export function validateManualBpm(bpm: number): string | undefined {
  if (!Number.isFinite(bpm)) return 'Please enter a valid number for BPM.';
  if (bpm < MIN_BPM || bpm > MAX_BPM) {
    return `BPM must be between ${MIN_BPM} and ${MAX_BPM}.`;
  }
  return undefined;
}

/** Returns the active BPM for an audio asset (`manualBpm` overrides `detectedBpm`). */
export function getEffectiveAssetBpm(
  asset: Pick<AudioAssetRecord, 'detectedBpm' | 'manualBpm'> | null | undefined,
): number | null {
  if (!asset) return null;
  if (typeof asset.manualBpm === 'number' && Number.isFinite(asset.manualBpm)) {
    return asset.manualBpm;
  }
  if (typeof asset.detectedBpm === 'number' && Number.isFinite(asset.detectedBpm)) {
    return asset.detectedBpm;
  }
  return null;
}

/** Formats a BPM value cleanly for UI badges (e.g. `120 BPM` or `128.5 BPM`). */
export function formatBpm(bpm: number | null | undefined): string {
  if (typeof bpm !== 'number' || !Number.isFinite(bpm) || bpm <= 0) return '— BPM';
  const rounded = Math.round(bpm * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded} BPM` : `${rounded.toFixed(1)} BPM`;
}

/**
 * Pure-TypeScript Automatic BPM & First-Beat Detector.
 *
 * Uses a fast, deterministic DSP pipeline:
 * 1. Mixes down to mono and checks overall RMS energy (handles silence cleanly).
 * 2. Computes a 100 Hz (10 ms hop) energy onset-strength envelope combining
 *    bass-emphasized (low-pass) energy and broadband transient energy.
 * 3. Evaluates lag autocorrelation across [65, 185] BPM with harmonic comb
 *    reinforcement and a gentle musical prior to reduce half/double-time errors.
 * 4. Refines the winning lag via parabolic interpolation and estimates
 *    `firstBeatOffsetSec` by phase-aligning the beat grid to the onset peaks.
 */
export function detectBpmFromAudioBuffer(
  buffer: ChannelBufferLike,
): BpmDetectionResult {
  const sampleRate = buffer.sampleRate || 44100;
  const totalSamples = buffer.length;
  const channels = Math.max(1, buffer.numberOfChannels);

  // Need at least 1.5 seconds of audio to estimate a rhythmic tempo
  if (totalSamples < sampleRate * 1.5) {
    return { detectedBpm: null, confidence: 0, firstBeatOffsetSec: 0 };
  }

  // Analyze up to 45 seconds (centered for long songs so intros/outros don't dominate)
  const maxAnalyzeSamples = Math.min(totalSamples, Math.floor(sampleRate * 45));
  const analyzeStartSample =
    totalSamples > maxAnalyzeSamples
      ? Math.floor((totalSamples - maxAnalyzeSamples) / 2)
      : 0;

  const ch0 = buffer.getChannelData(0);
  const ch1 = channels > 1 ? buffer.getChannelData(1) : null;

  // Frame hop = 10 ms (100 frames/second)
  const hopSize = Math.max(1, Math.round(sampleRate / 100));
  const frameRate = sampleRate / hopSize;
  const numFrames = Math.floor(maxAnalyzeSamples / hopSize);
  if (numFrames < 100) {
    return { detectedBpm: null, confidence: 0, firstBeatOffsetSec: 0 };
  }

  // Single-pole low-pass coefficient (~220 Hz cutoff) to emphasize kick/bass pulses
  const rc = 1 / (2 * Math.PI * 220);
  const dt = 1 / sampleRate;
  const lpAlpha = dt / (rc + dt);

  const energyEnv = new Float32Array(numFrames);
  let lpState = 0;
  let globalSqSum = 0;
  let globalCount = 0;

  for (let f = 0; f < numFrames; f++) {
    const base = analyzeStartSample + f * hopSize;
    let broadSum = 0;
    let lowSum = 0;

    for (let i = 0; i < hopSize; i++) {
      const idx = base + i;
      const mono = ch1 ? 0.5 * (ch0[idx]! + ch1[idx]!) : ch0[idx]!;
      lpState += lpAlpha * (mono - lpState);
      broadSum += mono * mono;
      lowSum += lpState * lpState;
    }

    globalSqSum += broadSum;
    globalCount += hopSize;

    const broadRms = Math.sqrt(broadSum / hopSize);
    const lowRms = Math.sqrt(lowSum / hopSize);
    // Blend low-frequency punch (60%) with full-band transient energy (40%)
    energyEnv[f] = lowRms * 0.6 + broadRms * 0.4;
  }

  // Silence check
  const globalRms = Math.sqrt(globalSqSum / Math.max(1, globalCount));
  if (globalRms < 0.0015) {
    return { detectedBpm: null, confidence: 0, firstBeatOffsetSec: 0 };
  }

  // Compute half-wave rectified onset strength (positive energy derivative)
  const onset = new Float32Array(numFrames);
  let onsetSum = 0;
  let onsetMax = 0;
  for (let f = 1; f < numFrames; f++) {
    const diff = energyEnv[f]! - energyEnv[f - 1]!;
    const val = diff > 0 ? diff : 0;
    onset[f] = val;
    onsetSum += val;
    if (val > onsetMax) onsetMax = val;
  }

  const onsetMean = onsetSum / numFrames;
  // Steady unmodulated tones or flat noise have almost no onset spikes
  if (onsetMax < 0.002 || onsetMean <= 0) {
    return { detectedBpm: null, confidence: 0, firstBeatOffsetSec: 0 };
  }

  // Adaptive local thresholding (subtract local moving mean to isolate rhythmic hits)
  const localRadius = 8;
  const centeredOnset = new Float32Array(numFrames);
  let activeEnergy = 0;
  for (let f = 0; f < numFrames; f++) {
    const start = Math.max(0, f - localRadius);
    const end = Math.min(numFrames, f + localRadius + 1);
    let localSum = 0;
    for (let j = start; j < end; j++) localSum += onset[j]!;
    const localAvg = localSum / (end - start);
    const v = Math.max(0, onset[f]! - localAvg * 1.05);
    centeredOnset[f] = v;
    activeEnergy += v * v;
  }

  if (activeEnergy < 1e-8) {
    return { detectedBpm: null, confidence: 0, firstBeatOffsetSec: 0 };
  }

  // Autocorrelation over lags corresponding to [DETECT_MIN_BPM, DETECT_MAX_BPM]
  const minLag = Math.max(10, Math.floor((60 * frameRate) / DETECT_MAX_BPM));
  const maxLag = Math.min(
    Math.floor(numFrames / 2) - 1,
    Math.ceil((60 * frameRate) / DETECT_MIN_BPM),
  );
  if (maxLag <= minLag) {
    return { detectedBpm: null, confidence: 0, firstBeatOffsetSec: 0 };
  }

  const rawCorr = new Float32Array(maxLag + 1);
  let zeroLag = 0;
  for (let i = 0; i < numFrames; i++) {
    zeroLag += centeredOnset[i]! * centeredOnset[i]!;
  }
  if (zeroLag <= 0) {
    return { detectedBpm: null, confidence: 0, firstBeatOffsetSec: 0 };
  }

  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    const limit = numFrames - lag;
    for (let i = 0; i < limit; i++) {
      sum += centeredOnset[i]! * centeredOnset[i + lag]!;
    }
    // Normalize by overlap length and zero-lag energy
    rawCorr[lag] = (sum / Math.max(1, limit)) / (zeroLag / numFrames);
  }

  // Score each candidate lag using comb reinforcement (1x, 2x) + gentle musical tempo prior
  const scores = new Float32Array(maxLag + 1);
  let bestLag = minLag;
  let bestScore = -1;
  let scoreSum = 0;
  let scoreCount = 0;

  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpm = (60 * frameRate) / lag;
    let comb = rawCorr[lag]!;
    const doubleLag = lag * 2;
    if (doubleLag <= maxLag) {
      comb += 0.5 * rawCorr[doubleLag]!;
    }
    // Gentle Gaussian prior centered at 120 BPM (sigma = 55 BPM) to gently break octave ties
    const prior = 0.85 + 0.15 * Math.exp(-0.5 * Math.pow((bpm - 120) / 55, 2));
    const score = comb * prior;
    scores[lag] = score;
    scoreSum += score;
    scoreCount++;

    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }

  const avgScore = scoreCount > 0 ? scoreSum / scoreCount : 0;
  const rawPeak = rawCorr[bestLag]!;
  // Peak-to-average contrast + absolute correlation strength -> confidence in [0, 1]
  const peakContrast = avgScore > 1e-6 ? bestScore / avgScore : 0;
  const confidence = Math.max(
    0,
    Math.min(1, Math.round(Math.min(rawPeak * 1.6, (peakContrast - 1.1) / 3.5) * 100) / 100),
  );

  if (confidence < MIN_CONFIDENCE_THRESHOLD || !Number.isFinite(bestScore) || bestScore <= 0) {
    return { detectedBpm: null, confidence, firstBeatOffsetSec: 0 };
  }

  // Parabolic interpolation around bestLag for sub-frame precision
  let refinedLag = bestLag;
  if (bestLag > minLag && bestLag < maxLag) {
    const y0 = rawCorr[bestLag - 1]!;
    const y1 = rawCorr[bestLag]!;
    const y2 = rawCorr[bestLag + 1]!;
    const denom = y0 - 2 * y1 + y2;
    if (Math.abs(denom) > 1e-9) {
      const shift = Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / denom));
      refinedLag = bestLag + shift;
    }
  }

  let detectedBpm = (60 * frameRate) / refinedLag;
  // Snap to integer if within 0.25 BPM of a whole integer (most digital tracks are integer BPM)
  const nearestInt = Math.round(detectedBpm);
  if (Math.abs(detectedBpm - nearestInt) <= 0.25) {
    detectedBpm = nearestInt;
  } else {
    detectedBpm = Math.round(detectedBpm * 10) / 10;
  }
  detectedBpm = clampBpm(detectedBpm);

  // Estimate firstBeatOffsetSec by phase-aligning the beat period on the start of the track
  const firstBeatOffsetSec = estimateFirstBeatOffsetSec(
    buffer,
    detectedBpm,
    hopSize,
    frameRate,
  );

  return {
    detectedBpm,
    confidence,
    firstBeatOffsetSec,
  };
}

/**
 * Estimates the timestamp (seconds from 0.0s) of the first strong beat in `buffer`
 * given a known `bpm`.
 */
function estimateFirstBeatOffsetSec(
  buffer: ChannelBufferLike,
  bpm: number,
  hopSize: number,
  frameRate: number,
): number {
  const sampleRate = buffer.sampleRate || 44100;
  const channels = Math.max(1, buffer.numberOfChannels);
  const ch0 = buffer.getChannelData(0);
  const ch1 = channels > 1 ? buffer.getChannelData(1) : null;

  // Scan the first 12 seconds of the track to find the initial beat phase
  const scanSamples = Math.min(buffer.length, Math.floor(sampleRate * 12));
  const scanFrames = Math.floor(scanSamples / hopSize);
  const periodFrames = (60 / bpm) * frameRate;
  if (scanFrames < periodFrames || periodFrames <= 1) return 0;

  const env = new Float32Array(scanFrames);
  for (let f = 0; f < scanFrames; f++) {
    const base = f * hopSize;
    let sum = 0;
    for (let i = 0; i < hopSize; i++) {
      const idx = base + i;
      const mono = ch1 ? 0.5 * (ch0[idx]! + ch1[idx]!) : ch0[idx]!;
      sum += mono * mono;
    }
    env[f] = Math.sqrt(sum / hopSize);
  }

  const onset = new Float32Array(scanFrames);
  for (let f = 1; f < scanFrames; f++) {
    const d = env[f]! - env[f - 1]!;
    onset[f] = d > 0 ? d : 0;
  }

  const maxPhaseFrames = Math.min(scanFrames - 1, Math.ceil(periodFrames));
  let bestPhase = 0;
  let bestPhaseEnergy = -1;

  for (let phase = 0; phase < maxPhaseFrames; phase++) {
    let total = 0;
    let hits = 0;
    for (let k = 0; ; k++) {
      const frameIdx = Math.round(phase + k * periodFrames);
      if (frameIdx >= scanFrames) break;
      // Sum small ±1 frame window around each expected beat
      const prev = frameIdx > 0 ? onset[frameIdx - 1]! * 0.5 : 0;
      const curr = onset[frameIdx]!;
      const next = frameIdx + 1 < scanFrames ? onset[frameIdx + 1]! * 0.5 : 0;
      total += prev + curr + next;
      hits++;
    }
    const avg = hits > 0 ? total / hits : 0;
    if (avg > bestPhaseEnergy) {
      bestPhaseEnergy = avg;
      bestPhase = phase;
    }
  }

  // Convert frame index back to seconds (accounting for the 1-frame derivative offset)
  const offsetSec = Math.max(0, (bestPhase - 0.5) / frameRate);
  return Math.round(offsetSec * 1000) / 1000;
}
