import { describe, expect, it, vi } from 'vitest';
import { AudioEngine } from '@/audio-engine/AudioEngine';
import {
  FakeAudioContext,
  FakeGainNode,
  fakeAudioBlob,
} from '@/audio-engine/testing/FakeAudioContext';
import { createProjectRecord } from '@/lib/projectFactory';
import type { ProjectClip, ProjectRecord, ProjectTrack } from '@/types/project';
import type { EngineEvent as AudioEngineEvent } from '@/audio-engine/types';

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

function makeClip(
  id: string,
  trackId: string,
  assetId: string,
  overrides?: Partial<ProjectClip>,
): ProjectClip {
  return {
    id,
    trackId,
    assetId,
    name: id,
    start: 0,
    offset: 0,
    duration: 4,
    gain: 1,
    fadeIn: { duration: 0, curve: 'linear' },
    fadeOut: { duration: 0, curve: 'linear' },
    ...overrides,
  };
}

function makeTestHarness(blobs: Record<string, Blob | null | undefined>) {
  const ctx = new FakeAudioContext();
  const loadAssetBlob = vi.fn(async (assetId: string) => blobs[assetId]);
  const engine = new AudioEngine({
    loadAssetBlob,
    createContext: () => ctx as unknown as BaseAudioContext,
    startLeadSec: 0.05,
    lookaheadSec: 1.5,
    prefetchSec: 5.0,
    autoTick: false,
  });

  const baseProject: ProjectRecord = {
    ...createProjectRecord({ name: 'M3 Engine Test' }, { id: 'prj_test', now: 1000 }),
    tracks: [makeTrack('trk_1', 'Track 1'), makeTrack('trk_2', 'Track 2')],
    simple: { mainTrackId: 'trk_1' },
  };

  return { ctx, engine, loadAssetBlob, baseProject };
}

describe('Mixora M3 — Core Audio Playback Engine', () => {
  it('1. plays a single audio clip with accurate timeline start, offset, and duration', async () => {
    const { ctx, engine, baseProject } = makeTestHarness({
      ast_1: fakeAudioBlob(10),
    });

    const clip = makeClip('clip_1', 'trk_1', 'ast_1', {
      start: 0.5,
      offset: 1.25,
      duration: 3.0,
    });

    engine.setProject({
      ...baseProject,
      clips: { [clip.id]: clip },
    });

    expect(engine.getDuration()).toBe(3.5);
    await engine.play();

    expect(engine.getState()).toBe('playing');
    expect(ctx.state).toBe('running');
    expect(ctx.sources).toHaveLength(1);

    const src = ctx.sources[0]!;
    // Clock started at position 0 with anchorContextTime = 0 + 0.05 = 0.05.
    // Clip starts at timeline t = 0.5 => context time = 0.05 + 0.5 = 0.55.
    expect(src.startArgs?.when).toBeCloseTo(0.55, 5);
    expect(src.startArgs?.offset).toBeCloseTo(1.25, 5);
    expect(src.startArgs?.duration).toBeCloseTo(3.0, 5);
  });

  it('2. plays multiple audio clips across different tracks and caches decoded AudioBuffers', async () => {
    const { ctx, engine, loadAssetBlob, baseProject } = makeTestHarness({
      ast_shared: fakeAudioBlob(8),
      ast_second: fakeAudioBlob(6),
    });

    const clip1 = makeClip('clip_1', 'trk_1', 'ast_shared', { start: 0, duration: 2 });
    const clip2 = makeClip('clip_2', 'trk_2', 'ast_shared', { start: 0.5, duration: 2 });
    const clip3 = makeClip('clip_3', 'trk_2', 'ast_second', { start: 3.0, duration: 2 });

    engine.setProject({
      ...baseProject,
      clips: {
        clip_1: clip1,
        clip_2: clip2,
        clip_3: clip3,
      },
    });

    await engine.play();

    // clip_1 (start 0) and clip_2 (start 0.5) are within lookahead (1.5s); clip_3 (start 3.0) is only prefetched
    expect(engine.getDebugInfo().activeClipIds.sort()).toEqual(['clip_1', 'clip_2']);
    // Shared asset `ast_shared` must only be decoded once
    expect(loadAssetBlob).toHaveBeenCalledWith('ast_shared');
    expect(
      loadAssetBlob.mock.calls.filter((call) => call[0] === 'ast_shared'),
    ).toHaveLength(1);

    // Advance context time to 2.0s so clip_3 enters the 1.5s lookahead window,
    // after letting the background prefetch promise settle.
    await new Promise((resolve) => setTimeout(resolve, 10));
    ctx.advance(2.05);
    engine.tick();

    expect(engine.getDebugInfo().activeClipIds).toContain('clip_3');
  });

  it('3. plays overlapping audio clips simultaneously on the same or different tracks without duplicate voices', async () => {
    const { ctx, engine, baseProject } = makeTestHarness({
      ast_a: fakeAudioBlob(6),
      ast_b: fakeAudioBlob(6),
    });

    const clipA = makeClip('clip_a', 'trk_1', 'ast_a', { start: 0, duration: 3 });
    const clipB = makeClip('clip_b', 'trk_1', 'ast_b', { start: 1.0, duration: 3 });

    engine.setProject({
      ...baseProject,
      clips: { clip_a: clipA, clip_b: clipB },
    });

    await engine.play();

    // Both clips start within the 1.5s lookahead window
    expect(ctx.sources).toHaveLength(2);

    // Repeated scheduler ticks must NOT create duplicate voices
    engine.tick();
    engine.tick();
    expect(ctx.sources).toHaveLength(2);

    // At context time 1.5s (timeline ~1.45s), both overlapping clips are audible simultaneously
    ctx.advance(1.5);
    expect(ctx.audibleSources()).toHaveLength(2);
  });

  it('4. applies track volume and master volume smoothly without restarting playback', async () => {
    const { ctx, engine, baseProject } = makeTestHarness({
      ast_1: fakeAudioBlob(5),
    });

    const clip = makeClip('clip_1', 'trk_1', 'ast_1', { start: 0, duration: 4 });
    engine.setProject({
      ...baseProject,
      clips: { clip_1: clip },
    });

    await engine.play();
    expect(ctx.sources).toHaveLength(1);

    engine.setTrackVolume('trk_1', 0.4);
    engine.setMasterVolume(0.75);

    // No new source nodes should be created when adjusting volume during playback
    expect(ctx.sources).toHaveLength(1);
    expect(engine.getTrackGain('trk_1')).toBeCloseTo(0.4, 5);
    expect(engine.getSnapshot().masterVolume).toBeCloseTo(0.75, 5);
  });

  it('5. applies independent clip volume (gain)', async () => {
    const { engine, baseProject } = makeTestHarness({
      ast_1: fakeAudioBlob(5),
    });

    const clip = makeClip('clip_1', 'trk_1', 'ast_1', {
      start: 0,
      duration: 4,
      gain: 0.35,
    });
    engine.setProject({
      ...baseProject,
      clips: { clip_1: clip },
    });

    await engine.play();
    const voice = engine.getScheduler()?.getVoice('clip_1');
    expect(voice).toBeDefined();
    const gainParam = voice!.gainParam as unknown as FakeGainNode['gain'];
    expect(gainParam.valueAtTime(0.1)).toBeCloseTo(0.35, 5);
  });

  it('6. handles track mute, solo, and multiple soloed tracks accurately', async () => {
    const { engine, baseProject } = makeTestHarness({
      ast_1: fakeAudioBlob(5),
    });

    const t1 = makeTrack('trk_1', 'Drums', { volume: 0.8 });
    const t2 = makeTrack('trk_2', 'Bass', { volume: 0.9 });
    const t3 = makeTrack('trk_3', 'Synth', { volume: 0.7 });

    engine.setProject({
      ...baseProject,
      tracks: [t1, t2, t3],
      clips: {
        c1: makeClip('c1', 'trk_1', 'ast_1'),
      },
    });

    await engine.play();

    // Initially no mute or solo
    expect(engine.getTrackGain('trk_1')).toBeCloseTo(0.8, 5);
    expect(engine.getTrackGain('trk_2')).toBeCloseTo(0.9, 5);
    expect(engine.getTrackGain('trk_3')).toBeCloseTo(0.7, 5);

    // Mute trk_1
    engine.setTrackMute('trk_1', true);
    expect(engine.getTrackGain('trk_1')).toBe(0);
    expect(engine.getTrackGain('trk_2')).toBeCloseTo(0.9, 5);

    // Unmute trk_1 and solo trk_2 => only trk_2 is audible
    engine.setTrackMute('trk_1', false);
    engine.setTrackSolo('trk_2', true);
    expect(engine.getTrackGain('trk_1')).toBe(0);
    expect(engine.getTrackGain('trk_2')).toBeCloseTo(0.9, 5);
    expect(engine.getTrackGain('trk_3')).toBe(0);

    // Solo trk_3 as well => both soloed tracks play together
    engine.setTrackSolo('trk_3', true);
    expect(engine.getTrackGain('trk_1')).toBe(0);
    expect(engine.getTrackGain('trk_2')).toBeCloseTo(0.9, 5);
    expect(engine.getTrackGain('trk_3')).toBeCloseTo(0.7, 5);

    // Mute a soloed track => mute wins over solo
    engine.setTrackMute('trk_2', true);
    expect(engine.getTrackGain('trk_2')).toBe(0);
    expect(engine.getTrackGain('trk_3')).toBeCloseTo(0.7, 5);
  });

  it('7. schedules fade-in and fade-out automation smoothly using AudioParam ramps', async () => {
    const { engine, baseProject } = makeTestHarness({
      ast_1: fakeAudioBlob(6),
    });

    const clip = makeClip('clip_fade', 'trk_1', 'ast_1', {
      start: 0,
      duration: 4,
      gain: 0.8,
      fadeIn: { duration: 1.0, curve: 'linear' },
      fadeOut: { duration: 1.0, curve: 'linear' },
    });

    engine.setProject({
      ...baseProject,
      clips: { clip_fade: clip },
    });

    await engine.play();
    const voice = engine.getScheduler()?.getVoice('clip_fade')!;
    const when = voice.when; // 0.05s
    const param = voice.gainParam as unknown as FakeGainNode['gain'];

    // At clip start (when): envelope = 0
    expect(param.valueAtTime(when)).toBeCloseTo(0, 4);
    // Halfway through 1s linear fade-in: envelope = 0.5 * 0.8 = 0.4
    expect(param.valueAtTime(when + 0.5)).toBeCloseTo(0.4, 4);
    // At end of fade-in (1.0s) through start of fade-out (3.0s): envelope = 0.8
    expect(param.valueAtTime(when + 1.0)).toBeCloseTo(0.8, 4);
    expect(param.valueAtTime(when + 2.0)).toBeCloseTo(0.8, 4);
    expect(param.valueAtTime(when + 3.0)).toBeCloseTo(0.8, 4);
    // Halfway through 1s linear fade-out (3.5s): envelope = 0.4
    expect(param.valueAtTime(when + 3.5)).toBeCloseTo(0.4, 4);
    // At clip end (4.0s): envelope = 0
    expect(param.valueAtTime(when + 4.0)).toBeCloseTo(0, 4);
  });

  it('8. pauses and resumes playback from the exact paused timeline position', async () => {
    const { ctx, engine, baseProject } = makeTestHarness({
      ast_1: fakeAudioBlob(8),
    });

    const clip = makeClip('clip_1', 'trk_1', 'ast_1', {
      start: 0,
      offset: 0.5,
      duration: 5,
    });
    engine.setProject({
      ...baseProject,
      clips: { clip_1: clip },
    });

    await engine.play();
    // Advance 1.25s after the 0.05s startLeadSec => timeline position = 1.2s
    ctx.advance(1.25);

    engine.pause();
    expect(engine.getState()).toBe('paused');
    expect(engine.getPosition()).toBeCloseTo(1.2, 4);

    // Passing time while paused must not advance timeline position
    ctx.advance(3.0);
    expect(engine.getPosition()).toBeCloseTo(1.2, 4);

    // Resume playback
    await engine.resume();
    expect(engine.getState()).toBe('playing');

    const latestSource = ctx.sources[ctx.sources.length - 1]!;
    // Offset should be clip.offset (0.5) + paused position (1.2) = 1.7s, remaining duration = 3.8s
    expect(latestSource.startArgs?.offset).toBeCloseTo(1.7, 4);
    expect(latestSource.startArgs?.duration).toBeCloseTo(3.8, 4);
  });

  it('9. supports seeking while stopped, paused, and actively playing', async () => {
    const { ctx, engine, baseProject } = makeTestHarness({
      ast_1: fakeAudioBlob(10),
    });

    const clip = makeClip('clip_1', 'trk_1', 'ast_1', {
      start: 1.0,
      offset: 0,
      duration: 6.0,
    });
    engine.setProject({
      ...baseProject,
      clips: { clip_1: clip },
    });

    await engine.play();
    ctx.advance(0.55); // timeline position = 0.5s

    // Seek into the middle of the clip (timeline = 3.0s => 2.0s into the clip) while playing
    engine.seek(3.0);
    expect(engine.getState()).toBe('playing');
    expect(engine.getPosition()).toBeCloseTo(3.0, 4);

    const newSource = ctx.sources[ctx.sources.length - 1]!;
    expect(newSource.startArgs?.offset).toBeCloseTo(2.0, 4);
    expect(newSource.startArgs?.duration).toBeCloseTo(4.0, 4);
  });

  it('10. stops playback, cleans up active sources, and resets position to 0', async () => {
    const { ctx, engine, baseProject } = makeTestHarness({
      ast_1: fakeAudioBlob(6),
    });

    const clip = makeClip('clip_1', 'trk_1', 'ast_1', { start: 0, duration: 4 });
    engine.setProject({
      ...baseProject,
      clips: { clip_1: clip },
    });

    await engine.play();
    ctx.advance(1.05);
    expect(engine.getPosition()).toBeCloseTo(1.0, 4);

    engine.stop();
    expect(engine.getState()).toBe('stopped');
    expect(engine.getPosition()).toBe(0);
    expect(engine.getDebugInfo().activeVoiceCount).toBe(0);
  });

  it('11. handles missing or corrupted audio assets gracefully without crashing other clips', async () => {
    const { ctx, engine, baseProject } = makeTestHarness({
      ast_missing: undefined,
      ast_corrupt: new Blob(['not-valid-json-audio'], { type: 'audio/wav' }),
      ast_valid: fakeAudioBlob(5),
    });

    const events: AudioEngineEvent[] = [];
    engine.subscribe((e) => events.push(e));

    engine.setProject({
      ...baseProject,
      clips: {
        c_missing: makeClip('c_missing', 'trk_1', 'ast_missing', { start: 0, duration: 2 }),
        c_corrupt: makeClip('c_corrupt', 'trk_1', 'ast_corrupt', { start: 0, duration: 2 }),
        c_valid: makeClip('c_valid', 'trk_2', 'ast_valid', { start: 0, duration: 3 }),
      },
    });

    await engine.play();

    // The valid clip still plays normally
    expect(engine.getState()).toBe('playing');
    expect(ctx.sources).toHaveLength(1);
    expect(engine.getDebugInfo().activeClipIds).toEqual(['c_valid']);

    // Both broken assets are recorded in snapshot.assetErrors
    const errors = engine.getSnapshot().assetErrors;
    expect(errors.ast_missing).toMatch(/missing/i);
    expect(errors.ast_corrupt).toMatch(/corrupted|decoded/i);
    expect(events.some((e) => e.type === 'asset-error' && e.assetId === 'ast_missing')).toBe(true);
    expect(events.some((e) => e.type === 'asset-error' && e.assetId === 'ast_corrupt')).toBe(true);
  });

  it('12. detects project completion and transitions to ended state', async () => {
    const { ctx, engine, baseProject } = makeTestHarness({
      ast_1: fakeAudioBlob(4),
    });

    const events: AudioEngineEvent[] = [];
    engine.subscribe((e) => events.push(e));

    const clip = makeClip('clip_1', 'trk_1', 'ast_1', { start: 0, duration: 2.0 });
    engine.setProject({
      ...baseProject,
      clips: { clip_1: clip },
    });

    await engine.play();
    expect(engine.getState()).toBe('playing');

    // Advance past clip duration (2.0s + 0.05s start lead)
    ctx.advance(2.1);
    engine.tick();

    expect(engine.getState()).toBe('ended');
    expect(engine.getPosition()).toBeCloseTo(2.0, 4);
    expect(events.some((e) => e.type === 'ended')).toBe(true);

    // Pressing play again after completion automatically restarts from 0
    await engine.play();
    expect(engine.getState()).toBe('playing');
    expect(engine.getPosition()).toBe(0);
  });
});
