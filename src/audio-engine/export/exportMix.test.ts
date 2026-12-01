import { describe, expect, it, vi } from 'vitest';
import {
  computeEffectTailSec,
  encodeMp3Blob,
  encodeWavBuffer,
  exportProjectMix,
  normalizeExportFileName,
  parseWavHeader,
  renderProjectOffline,
} from '@/audio-engine/export';
import {
  createDefaultDelayEffect,
  createDefaultEqEffect,
  createDefaultReverbEffect,
  normalizeEffectChainSpecs,
} from '@/audio-engine/effects';
import {
  FakeAudioBuffer,
  FakeAudioContext,
  fakeAudioBlob,
} from '@/audio-engine/testing/FakeAudioContext';
import { verifyAudioHeaderBytes } from '@/audio/validation';
import { createProjectRecord } from '@/lib/projectFactory';
import {
  addClipFromAsset,
  applyCrossfadeBetweenClips,
} from '@/lib/timelineEditing';
import type { ProjectRecord, ProjectTrack } from '@/types/project';

function makeTrack(id: string, name: string, overrides?: Partial<ProjectTrack>): ProjectTrack {
  return {
    id,
    name,
    color: '#a78bfa',
    volume: 1,
    pan: 0,
    mute: false,
    solo: false,
    effects: [],
    ...overrides,
  };
}

function makeBaseProject(): ProjectRecord {
  const base = createProjectRecord({ name: 'M6 Export Test Mix' }, { id: 'prj_m6', now: 1000 });
  return {
    ...base,
    tracks: [makeTrack('trk_1', 'Main Mix'), makeTrack('trk_2', 'Layer 2')],
    simple: { mainTrackId: 'trk_1' },
  };
}

describe('Mixora M6 — Offline Audio Rendering, WAV (16/24-bit) & MP3 (128-320 kbps) Export', () => {
  it('1. generates valid 16-bit and 24-bit WAV headers and PCM sample data across 44.1 kHz and 48 kHz', async () => {
    const buffer44 = new FakeAudioBuffer(0.5, 2, 44100);
    const wav16 = await encodeWavBuffer(buffer44, {
      bitDepth: 16,
      channels: 2,
      sampleRate: 44100,
    });

    expect(verifyAudioHeaderBytes(wav16, 'WAV').valid).toBe(true);
    const header16 = parseWavHeader(wav16);
    expect(header16.riffId).toBe('RIFF');
    expect(header16.waveId).toBe('WAVE');
    expect(header16.audioFormat).toBe(1);
    expect(header16.numChannels).toBe(2);
    expect(header16.sampleRate).toBe(44100);
    expect(header16.bitsPerSample).toBe(16);
    expect(header16.blockAlign).toBe(4); // 2 ch * 2 bytes
    expect(header16.byteRate).toBe(44100 * 4);
    expect(header16.frameCount).toBe(22050);
    expect(wav16.byteLength).toBe(44 + 22050 * 4);

    // 24-bit mono at 48 kHz
    const buffer48 = new FakeAudioBuffer(0.25, 2, 48000);
    const wav24Mono = await encodeWavBuffer(buffer48, {
      bitDepth: 24,
      channels: 1,
      sampleRate: 48000,
    });

    expect(verifyAudioHeaderBytes(wav24Mono, 'WAV').valid).toBe(true);
    const header24 = parseWavHeader(wav24Mono);
    expect(header24.numChannels).toBe(1);
    expect(header24.sampleRate).toBe(48000);
    expect(header24.bitsPerSample).toBe(24);
    expect(header24.blockAlign).toBe(3); // 1 ch * 3 bytes
    expect(header24.byteRate).toBe(48000 * 3);
    expect(header24.frameCount).toBe(12000);
    expect(wav24Mono.byteLength).toBe(44 + 12000 * 3);

    // Confirm non-zero PCM audio payload exists past byte 44
    const pcmBytes = new Uint8Array(wav16, 44);
    expect(pcmBytes.some((b) => b !== 0)).toBe(true);
  });

  it('2. encodes valid MP3 audio across supported bitrates (128, 192, 256, 320 kbps) and channel configurations', async () => {
    const rendered = new FakeAudioBuffer(0.4, 2, 44100);

    for (const bitrate of [128, 192, 256, 320] as const) {
      const mp3Blob = await encodeMp3Blob(rendered, {
        bitrateKbps: bitrate,
        channels: 2,
        sampleRate: 44100,
      });
      expect(mp3Blob.type).toBe('audio/mpeg');
      expect(mp3Blob.size).toBeGreaterThan(500);

      const mp3Buf = await mp3Blob.arrayBuffer();
      expect(verifyAudioHeaderBytes(mp3Buf, 'MP3').valid).toBe(true);
    }

    // Mono MP3 at 48 kHz
    const monoMp3 = await encodeMp3Blob(new FakeAudioBuffer(0.3, 1, 48000), {
      bitrateKbps: 192,
      channels: 1,
      sampleRate: 48000,
    });
    expect(monoMp3.type).toBe('audio/mpeg');
    expect(verifyAudioHeaderBytes(await monoMp3.arrayBuffer(), 'MP3').valid).toBe(true);
  });

  it('3. renders multiple tracks, trimmed source offsets, overlapping clips, fades, and crossfades offline', async () => {
    const base = makeBaseProject();

    // Add two clips on trk_1 and crossfade them by 0.5s; plus an overlapping trimmed clip on trk_2
    const { project: p1, clip: c1 } = addClipFromAsset(
      base,
      'trk_1',
      { id: 'ast_1', fileName: 'intro.wav', durationSec: 2.0 },
      { timelineStart: 0 },
    );
    const { project: p2, clip: c2 } = addClipFromAsset(
      p1,
      'trk_1',
      { id: 'ast_2', fileName: 'outro.wav', durationSec: 2.0 },
      { timelineStart: 2.0 },
    );
    const xfade = applyCrossfadeBetweenClips(p2, c1.id, c2.id, {
      durationSec: 0.5,
      curve: 'equalPower',
    })!;

    // Trimmed clip on trk_2: starts at 0.5s, sourceStart=0.25s, sourceEnd=1.75s (duration 1.5s)
    const { project: p3 } = addClipFromAsset(
      xfade.project,
      'trk_2',
      { id: 'ast_3', fileName: 'layer.wav', durationSec: 3.0 },
      {
        timelineStart: 0.5,
        sourceStart: 0.25,
        sourceEnd: 1.75,
        gain: 0.8,
        fadeInSec: 0.2,
        fadeOutSec: 0.2,
      },
    );

    const contexts: FakeAudioContext[] = [];
    const renderOut = await renderProjectOffline({
      project: p3,
      sampleRate: 44100,
      channels: 2,
      loadAssetBlob: vi.fn(async () => fakeAudioBlob(3.0)),
      createOfflineContext: (ch, len, sr) => {
        const ctx = new FakeAudioContext(ch, len, sr);
        contexts.push(ctx);
        return ctx as unknown as OfflineAudioContext;
      },
    });
    const lastCtx = contexts[0]!;

    // Total timeline duration after 0.5s crossfade overlap on 2.0s + 2.0s clips is 3.5s
    expect(renderOut.clipEndSec).toBeCloseTo(3.5, 4);
    expect(renderOut.durationSec).toBeCloseTo(3.5, 4);
    expect(lastCtx?.sources).toHaveLength(3);

    // Check that the trimmed clip on trk_2 was scheduled with sourceOffset = 0.25 and duration = 1.5
    const trimmedSource = lastCtx!.sources.find(
      (s) => Math.abs((s.startArgs?.offset ?? 0) - 0.25) < 1e-4,
    );
    expect(trimmedSource).toBeDefined();
    expect(trimmedSource?.startArgs?.when).toBeCloseTo(0.5, 4);
    expect(trimmedSource?.startArgs?.duration).toBeCloseTo(1.5, 4);

    // Rendered audio buffer has audible non-zero samples
    const leftData = renderOut.renderedBuffer.getChannelData(0);
    let maxPeak = 0;
    for (let i = 0; i < leftData.length; i++) {
      const abs = Math.abs(leftData[i]!);
      if (abs > maxPeak) maxPeak = abs;
    }
    expect(maxPeak).toBeGreaterThan(0.1);

    // Cleanup check: all temporary source nodes and track nodes were disconnected in finally{}
    expect(lastCtx!.sources.every((s) => s.disconnected)).toBe(true);
  });

  it('4. respects track volume, master volume, mute, and solo during offline rendering', async () => {
    const base = makeBaseProject();
    const { project: p1 } = addClipFromAsset(
      base,
      'trk_1',
      { id: 'ast_1', fileName: 'a.wav', durationSec: 1.0 },
      { timelineStart: 0 },
    );
    const { project: p2 } = addClipFromAsset(
      p1,
      'trk_2',
      { id: 'ast_2', fileName: 'b.wav', durationSec: 1.0 },
      { timelineStart: 0 },
    );

    // Mute both tracks -> rendered output must be pure digital silence (0)
    const mutedProject: ProjectRecord = {
      ...p2,
      tracks: p2.tracks.map((t) => ({ ...t, mute: true })),
    };

    const mutedRender = await renderProjectOffline({
      project: mutedProject,
      loadAssetBlob: async () => fakeAudioBlob(1.0),
      createOfflineContext: (ch, len, sr) =>
        new FakeAudioContext(ch, len, sr) as unknown as OfflineAudioContext,
    });

    const mutedSamples = mutedRender.renderedBuffer.getChannelData(0);
    expect(mutedSamples.every((v) => v === 0)).toBe(true);

    // Solo trk_1 with volume 0.5 and master volume 0.5 -> peak amplitude scales accordingly
    const soloProject: ProjectRecord = {
      ...p2,
      master: { ...p2.master, volume: 0.5 },
      tracks: [
        { ...p2.tracks[0]!, volume: 0.5, mute: false, solo: true },
        { ...p2.tracks[1]!, volume: 1.0, mute: false, solo: false },
      ],
    };

    const soloRender = await renderProjectOffline({
      project: soloProject,
      loadAssetBlob: async () => fakeAudioBlob(1.0),
      createOfflineContext: (ch, len, sr) =>
        new FakeAudioContext(ch, len, sr) as unknown as OfflineAudioContext,
    });

    const soloSamples = soloRender.renderedBuffer.getChannelData(0);
    let maxSoloPeak = 0;
    for (let i = 0; i < soloSamples.length; i++) {
      maxSoloPeak = Math.max(maxSoloPeak, Math.abs(soloSamples[i]!));
    }
    // FakeAudioBuffer default amplitude is 0.5; multiplied by track 0.5 * master 0.5 = 0.125
    expect(maxSoloPeak).toBeCloseTo(0.125, 2);
  });

  it('5. renders EQ, Reverb, and Delay effects and appends effect tail duration when Reverb/Delay are active', async () => {
    const base = makeBaseProject();
    const { project: withClip } = addClipFromAsset(
      base,
      'trk_1',
      { id: 'ast_1', fileName: 'chord.wav', durationSec: 1.0 },
      { timelineStart: 0 },
    );

    const projectWithFx: ProjectRecord = {
      ...withClip,
      tracks: withClip.tracks.map((t, idx) =>
        idx === 0
          ? {
              ...t,
              effects: normalizeEffectChainSpecs([
                {
                  ...createDefaultEqEffect(),
                  enabled: true,
                  params: { low: 4, mid: -2, midFreq: 1000, high: 3 },
                },
                {
                  ...createDefaultDelayEffect(),
                  enabled: true,
                  params: { time: 0.25, feedback: 0.35, mix: 0.3 },
                },
              ]),
            }
          : t,
      ),
      master: {
        ...withClip.master,
        effects: normalizeEffectChainSpecs([
          {
            ...createDefaultReverbEffect(),
            enabled: true,
            params: { mix: 0.3, decay: 1.6, preDelay: 0.02 },
          },
        ]),
      },
    };

    const tail = computeEffectTailSec(projectWithFx);
    expect(tail).toBeGreaterThan(1.0);

    const fxContexts: FakeAudioContext[] = [];
    const out = await renderProjectOffline({
      project: projectWithFx,
      sampleRate: 44100,
      loadAssetBlob: async () => fakeAudioBlob(1.0),
      createOfflineContext: (ch, len, sr) => {
        const ctx = new FakeAudioContext(ch, len, sr);
        fxContexts.push(ctx);
        return ctx as unknown as OfflineAudioContext;
      },
    });
    const capturedCtx = fxContexts[0]!;

    expect(out.clipEndSec).toBe(1.0);
    expect(out.effectTailSec).toBeCloseTo(tail, 3);
    expect(out.durationSec).toBeCloseTo(1.0 + tail, 3);
    // Verify EQ BiquadFilters, DelayNodes, and ConvolverNodes were instantiated and configured
    expect(capturedCtx!.biquadFilters.length).toBeGreaterThanOrEqual(6);
    expect(capturedCtx!.convolvers.some((c) => c.buffer !== null)).toBe(true);
  });

  it('6. supports export cancellation via AbortSignal and reports missing audio assets clearly', async () => {
    const base = makeBaseProject();
    const { project: withClip } = addClipFromAsset(
      base,
      'trk_1',
      { id: 'ast_missing', fileName: 'missing.wav', durationSec: 1.0 },
      { timelineStart: 0 },
    );

    // 1) Missing asset error
    await expect(
      exportProjectMix(
        withClip,
        {
          format: 'wav',
          sampleRate: 44100,
          wavBitDepth: 16,
          mp3BitrateKbps: 192,
          channels: 2,
          fileName: 'test',
        },
        {
          loadAssetBlob: async () => null,
          createOfflineContext: (ch, len, sr) =>
            new FakeAudioContext(ch, len, sr) as unknown as OfflineAudioContext,
        },
      ),
    ).rejects.toThrow(/missing from browser storage/i);

    // 2) Cancellation via AbortController
    const abortController = new AbortController();
    abortController.abort();

    await expect(
      exportProjectMix(
        withClip,
        {
          format: 'mp3',
          sampleRate: 44100,
          wavBitDepth: 16,
          mp3BitrateKbps: 192,
          channels: 2,
          fileName: 'cancelled-mix',
        },
        {
          loadAssetBlob: async () => fakeAudioBlob(1.0),
          signal: abortController.signal,
          createOfflineContext: (ch, len, sr) =>
            new FakeAudioContext(ch, len, sr) as unknown as OfflineAudioContext,
        },
      ),
    ).rejects.toThrow(/cancelled/i);

    // 3) Filename sanitization
    expect(normalizeExportFileName('My Cool:Mix/2026.mp3', 'wav')).toBe(
      'My Cool-Mix-2026.wav',
    );
    expect(normalizeExportFileName('   ', 'mp3')).toBe('mixora-mix.mp3');
  });
});
