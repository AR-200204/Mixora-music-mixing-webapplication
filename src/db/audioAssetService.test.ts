import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MixoraDatabase } from '@/db/database';
import { ProjectRepository } from '@/db/projectRepo';
import { AudioAssetService } from '@/db/audioAssetService';
import { MixoraDatabaseError } from '@/db/errors';
import {
  computePeaksFromAudioBuffer,
  type ChannelBufferLike,
  type DecodedAudioMetadata,
} from '@/audio/decoder';
import {
  validateAudioFileCandidate,
  verifyAudioHeaderBytes,
  MAX_AUDIO_FILE_BYTES,
} from '@/audio/validation';
import {
  createMockMp3HeaderArrayBuffer,
  createSineWavArrayBuffer,
} from '@/audio/testFixtures';

function makeFakeDecoder(meta?: Partial<DecodedAudioMetadata>) {
  return vi.fn(async (_buf: ArrayBuffer): Promise<DecodedAudioMetadata> => ({
    durationSec: meta?.durationSec ?? 12.5,
    sampleRate: meta?.sampleRate ?? 44100,
    channels: meta?.channels ?? 2,
    peaks: meta?.peaks ?? [0.1, 0.45, 0.9, 1, 0.6, 0.2],
  }));
}

describe('Mixora M2 — Audio Validation, Waveform Peak Extraction & Persistent AudioAssetService', () => {
  let testDb: MixoraDatabase;
  let projectRepo: ProjectRepository;
  let assetService: AudioAssetService;

  beforeEach(() => {
    testDb = new MixoraDatabase(`mixora_m2_test_${Date.now()}_${Math.random().toString(36).slice(2)}`);
    projectRepo = new ProjectRepository(testDb);
    assetService = new AudioAssetService(testDb, makeFakeDecoder());
  });

  afterEach(async () => {
    await testDb.delete();
  });

  it('computes accurate waveform peaks from real channel sample data', () => {
    // Construct a 1000-sample stereo buffer whose first half has amplitude 0.25 and second half has amplitude 1.0
    const samples = new Float32Array(1000);
    for (let i = 0; i < 500; i++) samples[i] = i % 2 === 0 ? 0.25 : -0.25;
    for (let i = 500; i < 1000; i++) samples[i] = i % 2 === 0 ? 1.0 : -1.0;

    const fakeAudioBuffer: ChannelBufferLike = {
      length: 1000,
      duration: 1.0,
      sampleRate: 1000,
      numberOfChannels: 2,
      getChannelData: () => samples,
    };

    const peaks = computePeaksFromAudioBuffer(fakeAudioBuffer, 10);
    expect(peaks).toHaveLength(10);
    // First 5 buckets should normalize to 0.25, last 5 buckets to 1.0
    expect(peaks.slice(0, 5)).toEqual([0.25, 0.25, 0.25, 0.25, 0.25]);
    expect(peaks.slice(5, 10)).toEqual([1, 1, 1, 1, 1]);
  });

  it('validates supported formats (MP3 and WAV) and rejects unsupported extensions or oversized files', () => {
    expect(
      validateAudioFileCandidate({ name: 'track.mp3', type: 'audio/mpeg', size: 2048 }).valid,
    ).toBe(true);
    expect(
      validateAudioFileCandidate({ name: 'beat.wav', type: 'audio/wav', size: 4096 }).valid,
    ).toBe(true);

    const unsupported = validateAudioFileCandidate({
      name: 'video.mp4',
      type: 'video/mp4',
      size: 4096,
    });
    expect(unsupported.valid).toBe(false);
    expect(unsupported.error).toMatch(/supports MP3 and WAV/i);

    const oversized = validateAudioFileCandidate({
      name: 'huge.wav',
      type: 'audio/wav',
      size: MAX_AUDIO_FILE_BYTES + 1024,
    });
    expect(oversized.valid).toBe(false);
    expect(oversized.error).toMatch(/exceeds the 100 MB/i);
  });

  it('verifies WAV and MP3 magic headers and rejects corrupted files', () => {
    const validWav = createSineWavArrayBuffer({ durationSec: 0.2 });
    expect(verifyAudioHeaderBytes(validWav, 'WAV').valid).toBe(true);

    const validMp3 = createMockMp3HeaderArrayBuffer();
    expect(verifyAudioHeaderBytes(validMp3, 'MP3').valid).toBe(true);

    const corruptedBytes = new TextEncoder().encode(
      'This is plain text pretending to be a WAV audio file with enough length.',
    ).buffer;
    const corruptedWavCheck = verifyAudioHeaderBytes(corruptedBytes, 'WAV');
    expect(corruptedWavCheck.valid).toBe(false);
    expect(corruptedWavCheck.error).toMatch(/Corrupted or invalid WAV header/i);

    const corruptedMp3Check = verifyAudioHeaderBytes(corruptedBytes, 'MP3');
    expect(corruptedMp3Check.valid).toBe(false);
    expect(corruptedMp3Check.error).toMatch(/Corrupted or invalid MP3 file/i);
  });

  it('imports one MP3 and one WAV file, persists Blobs and peaks in IndexedDB, and reloads them across DB reopen', async () => {
    const dbName = testDb.name;
    const project = await projectRepo.createProject({ name: 'M2 Studio Project' });

    const wavBuffer = createSineWavArrayBuffer({ durationSec: 0.5 });
    const wavFile = new File([wavBuffer], 'lead-synth.wav', { type: 'audio/wav' });

    const mp3Buffer = createMockMp3HeaderArrayBuffer();
    const mp3File = new File([mp3Buffer], 'drums-loop.mp3', { type: 'audio/mpeg' });

    const importedWav = await assetService.importAudioFile(project.id, wavFile);
    const importedMp3 = await assetService.importAudioFile(project.id, mp3File);

    expect(importedWav.format).toBe('WAV');
    expect(importedWav.fileName).toBe('lead-synth.wav');
    expect(importedWav.peaks.length).toBeGreaterThan(0);

    expect(importedMp3.format).toBe('MP3');
    expect(importedMp3.fileName).toBe('drums-loop.mp3');

    // Simulate browser refresh by closing and reopening the Dexie database
    testDb.close();
    const reopenedDb = new MixoraDatabase(dbName);
    const reopenedService = new AudioAssetService(reopenedDb, makeFakeDecoder());

    const storedAssets = await reopenedService.listProjectAssets(project.id);
    expect(storedAssets).toHaveLength(2);
    expect(storedAssets.map((a) => a.fileName)).toEqual(['lead-synth.wav', 'drums-loop.mp3']);
    expect(storedAssets[0]?.peaks).toEqual([0.1, 0.45, 0.9, 1, 0.6, 0.2]);
    expect(storedAssets[0]?.byteSize).toBe(wavBuffer.byteLength);

    await reopenedDb.delete();
  });

  it('imports multiple files sequentially and prevents duplicate imports within the same project', async () => {
    const project = await projectRepo.createProject({ name: 'Batch Import Project' });
    const wav1 = new File([createSineWavArrayBuffer({ frequencyHz: 220, durationSec: 0.2 })], 'bass.wav', {
      type: 'audio/wav',
    });
    const wav2 = new File([createSineWavArrayBuffer({ frequencyHz: 880, durationSec: 0.2 })], 'chime.wav', {
      type: 'audio/wav',
    });

    const batchResults = await assetService.importAudioFiles(project.id, [wav1, wav2, wav1]);
    expect(batchResults).toHaveLength(3);
    expect(batchResults[0]?.status).toBe('imported');
    expect(batchResults[1]?.status).toBe('imported');
    expect(batchResults[2]?.status).toBe('duplicate');
    expect(batchResults[2]?.errorCode).toBe('DUPLICATE_ASSET');

    const assets = await assetService.listProjectAssets(project.id);
    expect(assets).toHaveLength(2);
  });

  it('removes an audio asset and cleans up any referencing project clips without breaking project data', async () => {
    const project = await projectRepo.createProject({ name: 'Cleanup Test Project' });
    const wavFile = new File([createSineWavArrayBuffer({ durationSec: 0.3 })], 'vocal.wav', {
      type: 'audio/wav',
    });
    const asset = await assetService.importAudioFile(project.id, wavFile);

    // Attach a clip referencing this asset to the project
    const mainTrackId = project.tracks[0]!.id;
    await projectRepo.saveProject({
      ...project,
      clips: {
        clip_1: {
          id: 'clip_1',
          trackId: mainTrackId,
          assetId: asset.id,
          name: 'Vocal Clip',
          start: 0,
          offset: 0,
          duration: 5,
          gain: 1,
          fadeIn: { duration: 0, curve: 'linear' },
          fadeOut: { duration: 0, curve: 'linear' },
        },
      },
    });

    await assetService.removeAudioAsset(project.id, asset.id);

    expect(await assetService.listProjectAssets(project.id)).toHaveLength(0);
    const updatedProject = await projectRepo.getProject(project.id);
    expect(updatedProject?.clips).toEqual({});
  });

  it('surfaces clear error codes when decoding fails or storage quota is exceeded', async () => {
    const project = await projectRepo.createProject({ name: 'Error Handling Project' });

    // 1. Corrupted WAV file
    const badWav = new File([new Uint8Array(128)], 'corrupted.wav', { type: 'audio/wav' });
    await expect(assetService.importAudioFile(project.id, badWav)).rejects.toMatchObject({
      code: 'AUDIO_DECODE_FAILED',
    });

    // 2. Simulated IndexedDB QuotaExceededError during write
    const goodWav = new File([createSineWavArrayBuffer({ durationSec: 0.2 })], 'good.wav', {
      type: 'audio/wav',
    });
    const quotaErr = new Error('The quota has been exceeded.');
    quotaErr.name = 'QuotaExceededError';
    vi.spyOn(testDb.audioAssets, 'add').mockRejectedValueOnce(quotaErr);

    await expect(assetService.importAudioFile(project.id, goodWav)).rejects.toBeInstanceOf(
      MixoraDatabaseError,
    );
  });
});
