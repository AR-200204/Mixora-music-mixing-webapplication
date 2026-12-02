import { describe, expect, it } from 'vitest';
import { stretchChannelDataWsola, stretchedBufferCacheKey } from '@/audio/timeStretch';
import { detectBpmFromAudioBuffer } from '@/audio/bpmDetector';
import { createRhythmicBeatSamples } from '@/audio/testFixtures';
import { AudioEngine } from '@/audio-engine/AudioEngine';
import {
  FakeAudioBuffer,
  FakeAudioContext,
  fakeAudioBlob,
} from '@/audio-engine/testing/FakeAudioContext';
import { renderProjectOffline, type OfflineContextLike } from '@/audio-engine/export/OfflineRenderer';
import { exportProjectMix } from '@/audio-engine/export/ExportService';
import { createProjectRecord } from '@/lib/projectFactory';
import { addClipFromAsset, updateClipTempoInProject } from '@/lib/timelineEditing';

/**
 * Estimates fundamental frequency (Hz) of a tonal signal using lag
 * autocorrelation over [80 Hz, 1200 Hz].
 */
function estimateFundamentalHz(samples: Float32Array, sampleRate: number): number {
  const start = Math.floor(samples.length * 0.2);
  const len = Math.min(4096, samples.length - start);
  const minLag = Math.floor(sampleRate / 1200);
  const maxLag = Math.floor(sampleRate / 80);

  let bestLag = minLag;
  let bestCorr = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    for (let i = 0; i < len - lag; i++) {
      sum += samples[start + i]! * samples[start + i + lag]!;
    }
    if (sum > bestCorr) {
      bestCorr = sum;
      bestLag = lag;
    }
  }
  return sampleRate / bestLag;
}

describe('M8.4 WSOLA Pitch-Preserving Time Stretching & Export Parity', () => {
  it('preserves 440 Hz musical pitch and stereo coherence when slowing down (0.8333x) and speeding up (1.20x)', () => {
    const sampleRate = 22050;
    const durationSec = 2.0;
    const len = Math.round(sampleRate * durationSec);
    const left = new Float32Array(len);
    const right = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const s = Math.sin((2 * Math.PI * 440 * i) / sampleRate);
      left[i] = s * 0.8;
      right[i] = s * 0.4;
    }
    const leftCopy = new Float32Array(left);

    // Slow down from 120 BPM -> 100 BPM (ratio = 100 / 120 = 0.8333)
    const slowed = stretchChannelDataWsola([left, right], sampleRate, 100 / 120);
    expect(slowed).toHaveLength(2);
    expect(slowed[0]!.length).toBeGreaterThan(len * 1.18);
    expect(slowed[0]!.length).toBeLessThan(len * 1.22);

    const slowedPitchL = estimateFundamentalHz(slowed[0]!, sampleRate);
    const slowedPitchR = estimateFundamentalHz(slowed[1]!, sampleRate);
    expect(Math.abs(slowedPitchL - 440)).toBeLessThanOrEqual(4);
    expect(Math.abs(slowedPitchR - 440)).toBeLessThanOrEqual(4);

    // Verify stereo amplitude ratio (~2:1) is preserved
    let rmsL = 0;
    let rmsR = 0;
    for (let i = 1000; i < slowed[0]!.length - 1000; i++) {
      rmsL += slowed[0]![i]! ** 2;
      rmsR += slowed[1]![i]! ** 2;
    }
    expect(Math.sqrt(rmsL / rmsR)).toBeCloseTo(2.0, 1);

    // Speed up from 100 BPM -> 120 BPM (ratio = 1.2)
    const spedUp = stretchChannelDataWsola([left, right], sampleRate, 1.2);
    expect(spedUp[0]!.length).toBeCloseTo(len / 1.2, -2);
    const spedPitch = estimateFundamentalHz(spedUp[0]!, sampleRate);
    expect(Math.abs(spedPitch - 440)).toBeLessThanOrEqual(4);

    // Original buffer must never be modified
    expect(left).toEqual(leftCopy);
  });

  it('matches a 120 BPM rhythmic song to 100 BPM cleanly via WSOLA', () => {
    const sampleRate = 22050;
    const samples120 = createRhythmicBeatSamples({
      bpm: 120,
      durationSec: 6.0,
      sampleRate,
    });

    const stretched = stretchChannelDataWsola([samples120], sampleRate, 100 / 120);
    const stretchedDurationSec = stretched[0]!.length / sampleRate;
    expect(stretchedDurationSec).toBeCloseTo(7.2, 1);

    const detection = detectBpmFromAudioBuffer({
      sampleRate,
      numberOfChannels: 1,
      length: stretched[0]!.length,
      duration: stretchedDurationSec,
      getChannelData: () => stretched[0]!,
    });
    expect(detection.detectedBpm).not.toBeNull();
    expect(Math.abs(detection.detectedBpm! - 100)).toBeLessThanOrEqual(1.5);
  });

  it('schedules both Pitch-Preserving (WSOLA) and Varispeed clips in AudioEngine and manages cache memory', async () => {
    const ctx = new FakeAudioContext();
    const blobs: Record<string, Blob> = {
      ast_a: fakeAudioBlob(4.0, 2),
      ast_b: fakeAudioBlob(4.0, 2),
    };

    const engine = new AudioEngine({
      loadAssetBlob: async (id) => blobs[id] ?? null,
      createContext: () => ctx as unknown as BaseAudioContext,
      autoTick: false,
      startLeadSec: 0,
    });

    let project = createProjectRecord({ name: 'Tempo Engine Test' });
    const trackId = project.tracks[0]!.id;

    // Song A: 100 BPM (1.0x), Song B: 120 BPM synced to 100 BPM (WSOLA)
    const rA = addClipFromAsset(project, trackId, {
      id: 'ast_a',
      fileName: 'a.wav',
      durationSec: 4,
      detectedBpm: 100,
    });
    const rB = addClipFromAsset(
      rA.project,
      trackId,
      {
        id: 'ast_b',
        fileName: 'b.wav',
        durationSec: 4,
        detectedBpm: 120,
      },
      { timelineStart: 4 },
    );
    project = updateClipTempoInProject(
      rB.project,
      rB.clip.id,
      { syncToProjectBpm: true, preservePitch: true },
      { durationSec: 4, detectedBpm: 120, manualBpm: null },
    );

    engine.setProject(project);
    await engine.preloadAll();

    const cache = engine.getBufferCache();
    const expectedKey = stretchedBufferCacheKey('ast_b', 100 / 120);
    expect(cache.has(expectedKey)).toBe(true);
    const stretchedBuf = cache.getStretched('ast_b', 100 / 120)!;
    expect(stretchedBuf.duration).toBeCloseTo(4.8, 1);

    // Switch Song B to Varispeed (preservePitch: false) -> stretched buffer evicted automatically
    const varispeedProject = updateClipTempoInProject(
      project,
      rB.clip.id,
      { preservePitch: false },
      { durationSec: 4, detectedBpm: 120, manualBpm: null },
    );
    engine.setProject(varispeedProject);
    expect(cache.has(expectedKey)).toBe(false);

    // Verify Varispeed schedules playbackRate = 0.8333
    await engine.play();
    engine.seek(4.0);
    engine.tick();
    const voiceB = engine.getScheduler()?.getVoice(rB.clip.id);
    expect(voiceB).toBeDefined();
    expect(voiceB!.sourceNode.playbackRate.value).toBeCloseTo(100 / 120, 3);

    engine.dispose();
  });

  it('renders WSOLA-matched clips in OfflineRenderer and exports valid WAV and MP3 files', async () => {
    const blobs: Record<string, Blob> = {
      ast_a: fakeAudioBlob(2.0, 2),
      ast_b: fakeAudioBlob(2.0, 2),
    };

    let project = createProjectRecord({ name: 'Tempo Export Test' });
    const trackId = project.tracks[0]!.id;
    const rA = addClipFromAsset(project, trackId, {
      id: 'ast_a',
      fileName: 'songA.wav',
      durationSec: 2,
      detectedBpm: 100,
    });
    const rB = addClipFromAsset(
      rA.project,
      trackId,
      {
        id: 'ast_b',
        fileName: 'songB.wav',
        durationSec: 2,
        detectedBpm: 120,
      },
      { timelineStart: 2 },
    );
    project = updateClipTempoInProject(
      rB.project,
      rB.clip.id,
      { syncToProjectBpm: true, preservePitch: true },
      { durationSec: 2, detectedBpm: 120, manualBpm: null },
    );
    // Total timeline duration = 2.0 + 2.4 = 4.4s
    expect(project.clips[rB.clip.id]!.duration).toBeCloseTo(2.4, 1);

    const createOfflineContext = (
      numberOfChannels: number,
      length: number,
      sampleRate: number,
    ): OfflineContextLike => {
      const fake = new FakeAudioContext();
      fake.sampleRate = sampleRate;
      return Object.assign(fake, {
        startRendering: async () =>
          new FakeAudioBuffer(length / sampleRate, numberOfChannels, sampleRate, length, 0.35),
      }) as unknown as OfflineContextLike;
    };

    const offlineOut = await renderProjectOffline({
      project,
      loadAssetBlob: async (id) => blobs[id] ?? null,
      sampleRate: 44100,
      channels: 2,
      createOfflineContext,
    });
    expect(offlineOut.durationSec).toBeCloseTo(4.4, 1);

    const wavResult = await exportProjectMix(
      project,
      {
        fileName: 'tempo-mix',
        format: 'wav',
        sampleRate: 44100,
        wavBitDepth: 16,
        mp3BitrateKbps: 192,
        channels: 2,
      },
      {
        loadAssetBlob: async (id) => blobs[id] ?? null,
        createOfflineContext,
      },
    );
    expect(wavResult.format).toBe('wav');
    expect(wavResult.byteSize).toBeGreaterThan(1000);

    const mp3Result = await exportProjectMix(
      project,
      {
        fileName: 'tempo-mix',
        format: 'mp3',
        sampleRate: 44100,
        wavBitDepth: 16,
        mp3BitrateKbps: 192,
        channels: 2,
      },
      {
        loadAssetBlob: async (id) => blobs[id] ?? null,
        createOfflineContext,
      },
    );
    expect(mp3Result.format).toBe('mp3');
    expect(mp3Result.byteSize).toBeGreaterThan(1000);
  });
});
