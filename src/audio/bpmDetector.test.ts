import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  clampBpm,
  detectBpmFromAudioBuffer,
  formatBpm,
  getEffectiveAssetBpm,
  validateManualBpm,
} from '@/audio/bpmDetector';
import type { ChannelBufferLike } from '@/audio/decoder';
import {
  createRhythmicBeatSamples,
  encodeSamplesToWavArrayBuffer,
} from '@/audio/testFixtures';
import { MixoraDatabase } from '@/db/database';
import { ProjectRepository } from '@/db/projectRepo';
import { AudioAssetService } from '@/db/audioAssetService';

function makeChannelBuffer(samples: Float32Array, sampleRate = 44100): ChannelBufferLike {
  return {
    length: samples.length,
    duration: samples.length / sampleRate,
    sampleRate,
    numberOfChannels: 1,
    getChannelData: () => samples,
  };
}

describe('Mixora M8.1 — Automatic BPM Detection & Manual BPM Persistence', () => {
  let testDb: MixoraDatabase;
  let projectRepo: ProjectRepository;
  let assetService: AudioAssetService;

  beforeEach(() => {
    testDb = new MixoraDatabase(
      `mixora_m81_test_${Date.now()}_${Math.random().toString(36).slice(2)}`,
    );
    projectRepo = new ProjectRepository(testDb);
    assetService = new AudioAssetService(testDb, async () => ({
      durationSec: 8.0,
      sampleRate: 44100,
      channels: 1,
      peaks: [0.2, 0.8, 0.3, 0.9],
      detectedBpm: 128,
      bpmConfidence: 0.86,
      firstBeatOffsetSec: 0.05,
    }));
  });

  afterEach(async () => {
    await testDb.delete();
  });

  it('1. accurately detects BPM across multiple synthetic rhythmic tempos (90, 100, 120, 128, 140 BPM)', () => {
    for (const targetBpm of [90, 100, 120, 128, 140]) {
      const samples = createRhythmicBeatSamples({
        bpm: targetBpm,
        durationSec: 10.0,
        sampleRate: 44100,
        firstBeatOffsetSec: 0,
      });
      const result = detectBpmFromAudioBuffer(makeChannelBuffer(samples, 44100));

      expect(result.detectedBpm).not.toBeNull();
      expect(Math.abs(result.detectedBpm! - targetBpm)).toBeLessThanOrEqual(1.0);
      expect(result.confidence).toBeGreaterThanOrEqual(0.4);
    }
  });

  it('2. estimates firstBeatOffsetSec accurately when beats start after an initial offset', () => {
    const samples = createRhythmicBeatSamples({
      bpm: 120,
      durationSec: 8.0,
      sampleRate: 44100,
      firstBeatOffsetSec: 0.25,
    });
    const result = detectBpmFromAudioBuffer(makeChannelBuffer(samples, 44100));

    expect(result.detectedBpm).not.toBeNull();
    expect(Math.abs(result.detectedBpm! - 120)).toBeLessThanOrEqual(1.0);
    // Tolerance ±30ms (3 analysis frames at 10ms hop)
    expect(Math.abs(result.firstBeatOffsetSec - 0.25)).toBeLessThanOrEqual(0.03);
  });

  it('3. handles pure silence and steady unmodulated tones cleanly as uncertain (detectedBpm = null)', () => {
    // Pure digital silence (4 seconds)
    const silence = new Float32Array(44100 * 4);
    const silenceResult = detectBpmFromAudioBuffer(makeChannelBuffer(silence, 44100));
    expect(silenceResult.detectedBpm).toBeNull();
    expect(silenceResult.confidence).toBe(0);
    expect(silenceResult.firstBeatOffsetSec).toBe(0);

    // Steady unmodulated 440 Hz sine tone (ambient drone with no beat)
    const drone = new Float32Array(44100 * 6);
    for (let i = 0; i < drone.length; i++) {
      drone[i] = Math.sin((2 * Math.PI * 440 * i) / 44100) * 0.4;
    }
    const droneResult = detectBpmFromAudioBuffer(makeChannelBuffer(drone, 44100));
    expect(droneResult.detectedBpm).toBeNull();
  });

  it('4. validates manual BPM bounds and resolves effective BPM priority cleanly', () => {
    expect(validateManualBpm(120)).toBeUndefined();
    expect(validateManualBpm(40)).toBeUndefined();
    expect(validateManualBpm(240)).toBeUndefined();
    expect(validateManualBpm(30)).toMatch(/between 40 and 240/i);
    expect(validateManualBpm(300)).toMatch(/between 40 and 240/i);
    expect(validateManualBpm(Number.NaN)).toMatch(/valid number/i);

    expect(clampBpm(128.44)).toBe(128.4);
    expect(formatBpm(120)).toBe('120 BPM');
    expect(formatBpm(128.5)).toBe('128.5 BPM');
    expect(formatBpm(null)).toBe('— BPM');

    expect(getEffectiveAssetBpm({ detectedBpm: 120, manualBpm: null })).toBe(120);
    expect(getEffectiveAssetBpm({ detectedBpm: 120, manualBpm: 125 })).toBe(125);
    expect(getEffectiveAssetBpm({ detectedBpm: null, manualBpm: 96 })).toBe(96);
    expect(getEffectiveAssetBpm({ detectedBpm: null, manualBpm: null })).toBeNull();
  });

  it('5. persists detected BPM and manual BPM corrections in IndexedDB across DB reopen without modifying audio Blob', async () => {
    const dbName = testDb.name;
    const project = await projectRepo.createProject({ name: 'M8.1 BPM Persistence' });

    const samples = createRhythmicBeatSamples({ bpm: 128, durationSec: 2.0 });
    const wavBuf = encodeSamplesToWavArrayBuffer(samples, 44100, 1);
    const wavFile = new File([wavBuf], 'club-beat-128.wav', { type: 'audio/wav' });

    const imported = await assetService.importAudioFile(project.id, wavFile);
    expect(imported.detectedBpm).toBe(128);
    expect(imported.bpmConfidence).toBe(0.86);
    expect(imported.firstBeatOffsetSec).toBe(0.05);
    expect(imported.manualBpm).toBeNull();
    const originalByteSize = imported.byteSize;

    // Apply manual BPM correction (e.g. user sets 130.5 BPM)
    const corrected = await assetService.updateAssetBpm(project.id, imported.id, 130.5);
    expect(corrected.manualBpm).toBe(130.5);
    expect(corrected.detectedBpm).toBe(128);
    expect(corrected.byteSize).toBe(originalByteSize);

    // Reject out-of-range manual BPM
    await expect(
      assetService.updateAssetBpm(project.id, imported.id, 500),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    // Close and reopen Dexie DB to simulate browser refresh
    testDb.close();
    const reopenedDb = new MixoraDatabase(dbName);
    const reopenedService = new AudioAssetService(reopenedDb);

    const reloaded = await reopenedService.getAsset(imported.id);
    expect(reloaded).toBeDefined();
    expect(reloaded?.detectedBpm).toBe(128);
    expect(reloaded?.manualBpm).toBe(130.5);
    expect(reloaded?.firstBeatOffsetSec).toBe(0.05);
    expect(reloaded?.byteSize).toBe(originalByteSize);

    // Resetting manual BPM back to null restores auto-detected BPM
    const reset = await reopenedService.updateAssetBpm(project.id, imported.id, null);
    expect(reset.manualBpm).toBeNull();
    expect(getEffectiveAssetBpm(reset)).toBe(128);

    await reopenedDb.delete();
  });

  it('6. handles weak/noisy rhythms and half-time/double-time octave disambiguation', () => {
    // Weak rhythm buried under low-level hum at 110 BPM
    const weak = createRhythmicBeatSamples({ bpm: 110, durationSec: 8.0, sampleRate: 22050 });
    for (let i = 0; i < weak.length; i++) {
      weak[i] = weak[i]! * 0.2 + Math.sin((2 * Math.PI * 180 * i) / 22050) * 0.08;
    }
    const weakResult = detectBpmFromAudioBuffer(makeChannelBuffer(weak, 22050));
    expect(weakResult.detectedBpm).not.toBeNull();
    expect(Math.abs(weakResult.detectedBpm! - 110)).toBeLessThanOrEqual(2.0);

    // 70 BPM (slow tempo) vs 140 BPM (double-time)
    const slow70 = createRhythmicBeatSamples({ bpm: 70, durationSec: 10.0, sampleRate: 22050 });
    const slowResult = detectBpmFromAudioBuffer(makeChannelBuffer(slow70, 22050));
    expect(slowResult.detectedBpm).not.toBeNull();
    const is70Or140 =
      Math.abs(slowResult.detectedBpm! - 70) <= 2.0 ||
      Math.abs(slowResult.detectedBpm! - 140) <= 2.0;
    expect(is70Or140).toBe(true);
  });
});
