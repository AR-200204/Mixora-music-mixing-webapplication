import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MixoraDatabase } from '@/db/database';
import { ProjectRepository } from '@/db/projectRepo';
import { AudioEngine } from '@/audio-engine/AudioEngine';
import {
  createDefaultDelayEffect,
  createDefaultEqEffect,
  createDefaultReverbEffect,
  normalizeEffectChainSpecs,
} from '@/audio-engine/effects';
import { exportProjectMix } from '@/audio-engine/export';
import {
  FakeAudioContext,
  fakeAudioBlob,
} from '@/audio-engine/testing/FakeAudioContext';
import { addClipFromAsset, splitClipAtPlayhead } from '@/lib/timelineEditing';
import {
  appendSongToSimpleMix,
  getSimpleModeSummary,
  reorderSimpleModeClip,
  setSimpleModeCrossfade,
  switchProjectEditorMode,
  updateSimpleClipControls,
} from '@/lib/simpleMode';
import type { ProjectRecord } from '@/types/project';

describe('Mixora M7 — Simple Mode, Studio Mode & Lossless Mode Switching', () => {
  let testDb: MixoraDatabase;
  let projectRepo: ProjectRepository;

  beforeEach(() => {
    testDb = new MixoraDatabase(
      `mixora_m7_test_${Date.now()}_${Math.random().toString(36).slice(2)}`,
    );
    projectRepo = new ProjectRepository(testDb);
  });

  afterEach(async () => {
    await testDb.delete();
  });

  it('1 & 2. switches between Simple Mode and Studio Mode and back without losing any project edits', async () => {
    const initial = await projectRepo.createProject({ name: 'Dual Mode Mix' });
    expect(initial.editorMode).toBe('simple');

    // Simple Mode edits: add two songs, trim song 1, apply a 1.0s crossfade
    const step1 = appendSongToSimpleMix(initial, {
      id: 'ast_1',
      fileName: 'song-one.wav',
      durationSec: 4.0,
    })!;
    const step2 = appendSongToSimpleMix(step1.project, {
      id: 'ast_2',
      fileName: 'song-two.wav',
      durationSec: 4.0,
    })!;
    const step3 = updateSimpleClipControls(
      step2.project,
      step1.clip.id,
      { gain: 0.85, fadeInSec: 0.4, sourceStart: 0.5, sourceEnd: 3.5 },
      4.0,
    );
    const step4 = setSimpleModeCrossfade(
      step3,
      step1.clip.id,
      step2.clip.id,
      1.0,
      'equalPower',
    );

    // Switch to Studio Mode
    const inStudio = switchProjectEditorMode(step4, 'studio');
    expect(inStudio.editorMode).toBe('studio');
    expect(inStudio.clips).toEqual(step4.clips);
    expect(inStudio.tracks).toEqual(step4.tracks);

    // Make Studio Mode advanced edits: add Track 2 with overlapping clip, pan, volume, and effects
    const track2 = {
      id: 'trk_studio_2',
      name: 'Studio Layer',
      color: '#22d3ee',
      volume: 0.75,
      pan: -0.45,
      mute: false,
      solo: false,
      effects: normalizeEffectChainSpecs([
        {
          ...createDefaultEqEffect(),
          enabled: true,
          params: { low: 5, mid: -1.5, midFreq: 1000, high: 3 },
        },
        {
          ...createDefaultDelayEffect(),
          enabled: true,
          params: { time: 0.3, feedback: 0.4, mix: 0.25 },
        },
      ]),
    };

    const withStudioTrack: ProjectRecord = {
      ...inStudio,
      tracks: [...inStudio.tracks, track2],
      master: {
        volume: 0.9,
        effects: normalizeEffectChainSpecs([
          {
            ...createDefaultReverbEffect(),
            enabled: true,
            params: { mix: 0.3, decay: 2.0, preDelay: 0.02 },
          },
        ]),
      },
    };
    const withStudioClip = addClipFromAsset(
      withStudioTrack,
      track2.id,
      { id: 'ast_3', fileName: 'vocal-hook.wav', durationSec: 2.5 },
      { timelineStart: 1.0, gain: 0.9 },
    ).project;

    // Switch back to Simple Mode
    const backInSimple = switchProjectEditorMode(withStudioClip, 'simple');
    expect(backInSimple.editorMode).toBe('simple');

    // Every clip, position, trim offset, volume, pan, fade, crossfade, track, and effect is preserved
    expect(backInSimple.tracks).toEqual(withStudioClip.tracks);
    expect(backInSimple.clips).toEqual(withStudioClip.clips);
    expect(backInSimple.master).toEqual(withStudioClip.master);

    // Simple Mode summary reports both main-track songs AND preserved Studio layers/effects
    const summary = getSimpleModeSummary(backInSimple);
    expect(summary.sequenceClips).toHaveLength(2);
    expect(summary.extraTrackCount).toBe(1);
    expect(summary.extraTrackClipCount).toBe(1);
    expect(summary.activeEffectsCount).toBe(3); // Track 2 EQ + Delay, Master Reverb
  });

  it('3, 4 & 5. saves and restores the selected editorMode and all tracks/clips/effects across database reopen (refresh)', async () => {
    const dbName = testDb.name;
    const created = await projectRepo.createProject({ name: 'Refresh Mode Persistence' });
    expect(created.editorMode).toBe('simple');

    const withSong = appendSongToSimpleMix(created, {
      id: 'ast_a',
      fileName: 'a.wav',
      durationSec: 5.0,
    })!.project;

    const studioProject = switchProjectEditorMode(
      {
        ...withSong,
        tracks: withSong.tracks.map((t) => ({ ...t, pan: 0.6, volume: 0.8 })),
      },
      'studio',
    );
    const saveRes = await projectRepo.saveProject(studioProject);
    expect(saveRes.written).toBe(true);

    // Simulate browser refresh: close and reopen Dexie DB
    testDb.close();
    const reopenedDb = new MixoraDatabase(dbName);
    const reopenedRepo = new ProjectRepository(reopenedDb);

    const reloaded = await reopenedRepo.getProject(created.id);
    expect(reloaded).toBeDefined();
    expect(reloaded?.editorMode).toBe('studio');
    expect(reloaded?.tracks[0]?.pan).toBe(0.6);
    expect(reloaded?.tracks[0]?.volume).toBe(0.8);
    expect(Object.keys(reloaded?.clips ?? {})).toHaveLength(1);

    await reopenedDb.delete();
  });

  it('6. performs Simple Mode editing operations (append, reorder, trim, fades, crossfade, split)', async () => {
    const base = await projectRepo.createProject({ name: 'Simple Ops' });
    const a = appendSongToSimpleMix(base, {
      id: 'ast_1',
      fileName: 'first.wav',
      durationSec: 4.0,
    })!;
    const b = appendSongToSimpleMix(a.project, {
      id: 'ast_2',
      fileName: 'second.wav',
      durationSec: 3.0,
    })!;

    expect(b.clip.start).toBe(4.0);

    // Reorder: move second.wav to index 0
    const reordered = reorderSimpleModeClip(b.project, b.clip.id, 0);
    const summaryAfterReorder = getSimpleModeSummary(reordered);
    expect(summaryAfterReorder.sequenceClips.map((c) => c.name)).toEqual([
      'second.wav',
      'first.wav',
    ]);
    expect(summaryAfterReorder.sequenceClips[0]?.start).toBe(0);
    expect(summaryAfterReorder.sequenceClips[1]?.start).toBe(3.0);

    // Apply 1.0s equal-power crossfade between second.wav (0..3) and first.wav (3..7 -> shifted to 2..6)
    const crossfaded = setSimpleModeCrossfade(
      reordered,
      b.clip.id,
      a.clip.id,
      1.0,
      'equalPower',
    );
    expect(crossfaded.clips[b.clip.id]?.fadeOut).toEqual({
      duration: 1.0,
      curve: 'equalPower',
    });
    expect(crossfaded.clips[a.clip.id]?.start).toBe(2.0);
    expect(crossfaded.clips[a.clip.id]?.fadeIn).toEqual({
      duration: 1.0,
      curve: 'equalPower',
    });

    // Remove crossfade (0s) restores flush back-to-back placement
    const uncrossfaded = setSimpleModeCrossfade(
      crossfaded,
      b.clip.id,
      a.clip.id,
      0,
    );
    expect(uncrossfaded.clips[b.clip.id]?.fadeOut.duration).toBe(0);
    expect(uncrossfaded.clips[a.clip.id]?.start).toBe(3.0);
    expect(uncrossfaded.clips[a.clip.id]?.fadeIn.duration).toBe(0);

    // Split second.wav at playhead 1.5s
    const split = splitClipAtPlayhead(uncrossfaded, b.clip.id, 1.5);
    expect(split).not.toBeNull();
    expect(Object.keys(split!.project.clips)).toHaveLength(3);
  });

  it('7 & 8. plays back cleanly in both modes, supports Studio track pan, and does not restart playback when switching modes', async () => {
    const base = await projectRepo.createProject({ name: 'Live Mode Switch Playback' });
    const withSong = appendSongToSimpleMix(base, {
      id: 'ast_1',
      fileName: 'beat.wav',
      durationSec: 5.0,
    })!.project;

    const ctx = new FakeAudioContext();
    const engine = new AudioEngine({
      loadAssetBlob: vi.fn(async () => fakeAudioBlob(5.0)),
      createContext: () => ctx as unknown as BaseAudioContext,
      startLeadSec: 0.05,
      lookaheadSec: 2.0,
      autoTick: false,
    });

    // Start playing in Simple Mode
    engine.setProject(withSong);
    await engine.play();
    expect(engine.getState()).toBe('playing');
    expect(ctx.sources).toHaveLength(1);

    ctx.advance(1.0);

    // Switch to Studio Mode during active playback: must NOT restart sources or interrupt playback!
    const studioProject = switchProjectEditorMode(withSong, 'studio');
    engine.setProject(studioProject);

    expect(engine.getState()).toBe('playing');
    expect(ctx.sources).toHaveLength(1);

    // Adjust Studio Mode track pan smoothly without restarting playback
    const trackId = studioProject.tracks[0]!.id;
    engine.setTrackPan(trackId, -0.7);
    expect(engine.getTrackPan(trackId)).toBeCloseTo(-0.7, 4);
    expect(ctx.sources).toHaveLength(1);

    // Switch back to Simple Mode during playback: still no restart!
    const simpleAgain = switchProjectEditorMode(engine.getProject()!, 'simple');
    engine.setProject(simpleAgain);
    expect(engine.getState()).toBe('playing');
    expect(ctx.sources).toHaveLength(1);
    expect(engine.getTrackPan(trackId)).toBeCloseTo(-0.7, 4);

    engine.dispose();
  });

  it('9. exports valid WAV and MP3 mixes identically from both Simple Mode and Studio Mode', async () => {
    const base = await projectRepo.createProject({ name: 'Dual Mode Export' });
    const s1 = appendSongToSimpleMix(base, {
      id: 'ast_1',
      fileName: 'intro.wav',
      durationSec: 1.0,
    })!;
    const s2 = appendSongToSimpleMix(s1.project, {
      id: 'ast_2',
      fileName: 'chorus.wav',
      durationSec: 1.0,
    })!;
    const simpleProject = setSimpleModeCrossfade(
      s2.project,
      s1.clip.id,
      s2.clip.id,
      0.5,
      'equalPower',
    );
    const studioProject = switchProjectEditorMode(simpleProject, 'studio');

    const wavFromSimple = await exportProjectMix(
      simpleProject,
      {
        format: 'wav',
        sampleRate: 44100,
        wavBitDepth: 16,
        mp3BitrateKbps: 192,
        channels: 2,
        fileName: 'simple-export',
      },
      {
        loadAssetBlob: async () => fakeAudioBlob(1.0),
        createOfflineContext: (ch, len, sr) =>
          new FakeAudioContext(ch, len, sr) as unknown as OfflineAudioContext,
      },
    );

    const mp3FromStudio = await exportProjectMix(
      studioProject,
      {
        format: 'mp3',
        sampleRate: 44100,
        wavBitDepth: 16,
        mp3BitrateKbps: 192,
        channels: 2,
        fileName: 'studio-export',
      },
      {
        loadAssetBlob: async () => fakeAudioBlob(1.0),
        createOfflineContext: (ch, len, sr) =>
          new FakeAudioContext(ch, len, sr) as unknown as OfflineAudioContext,
      },
    );

    expect(wavFromSimple.fileName).toBe('simple-export.wav');
    expect(wavFromSimple.durationSec).toBeCloseTo(1.5, 3);
    expect(wavFromSimple.byteSize).toBeGreaterThan(44);

    expect(mp3FromStudio.fileName).toBe('studio-export.mp3');
    expect(mp3FromStudio.durationSec).toBeCloseTo(1.5, 3);
    expect(mp3FromStudio.byteSize).toBeGreaterThan(500);
  });
});
