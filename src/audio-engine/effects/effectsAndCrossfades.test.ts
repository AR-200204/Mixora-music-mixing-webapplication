import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MixoraDatabase } from '@/db/database';
import { ProjectRepository } from '@/db/projectRepo';
import { AudioEngine } from '@/audio-engine/AudioEngine';
import {
  DelayEffectNode,
  EffectChain,
  EqEffectNode,
  ReverbEffectNode,
  createDefaultDelayEffect,
  createDefaultEqEffect,
  createDefaultReverbEffect,
  DELAY_MAX_FEEDBACK,
  EQ_HIGH_FREQ_HZ,
  EQ_LOW_FREQ_HZ,
  EQ_MAX_GAIN_DB,
  EQ_MIN_GAIN_DB,
  normalizeEffectChainSpecs,
} from '@/audio-engine/effects';
import { clipEnvelopeAt, curveValue } from '@/audio-engine/mixMath';
import {
  FakeAudioContext,
  FakeGainNode,
  fakeAudioBlob,
} from '@/audio-engine/testing/FakeAudioContext';
import { createProjectRecord } from '@/lib/projectFactory';
import {
  addClipFromAsset,
  applyCrossfadeBetweenClips,
  findTrackTransitionPairs,
  validateAndUpdateClipProperties,
} from '@/lib/timelineEditing';
import { buildFadeCurveSvgPaths } from '@/lib/fadeCurveSvg';
import type { ProjectRecord, ProjectTrack } from '@/types/project';

function makeTrack(id: string, name: string): ProjectTrack {
  return {
    id,
    name,
    color: '#a78bfa',
    volume: 1,
    pan: 0,
    mute: false,
    solo: false,
    effects: [],
  };
}

function makeBaseProject(): ProjectRecord {
  const base = createProjectRecord({ name: 'M5 Effects & Crossfades' }, { id: 'prj_m5', now: 1000 });
  return {
    ...base,
    tracks: [makeTrack('trk_1', 'Main Mix'), makeTrack('trk_2', 'Lead Track')],
    simple: { mainTrackId: 'trk_1' },
  };
}

describe('Mixora M5 — Audio Effects (EQ, Reverb, Delay), Fades & Crossfades', () => {
  let testDb: MixoraDatabase;
  let projectRepo: ProjectRepository;

  beforeEach(() => {
    testDb = new MixoraDatabase(
      `mixora_m5_test_${Date.now()}_${Math.random().toString(36).slice(2)}`,
    );
    projectRepo = new ProjectRepository(testDb);
  });

  afterEach(async () => {
    await testDb.delete();
  });

  it('1. configures 3-band EQ BiquadFilterNodes, clamps gains, and bypasses cleanly when disabled', () => {
    const ctx = new FakeAudioContext();
    const eq = new EqEffectNode(ctx as unknown as BaseAudioContext);

    expect(eq.lowFilter.type).toBe('lowshelf');
    expect(eq.lowFilter.frequency.value).toBe(EQ_LOW_FREQ_HZ);
    expect(eq.midFilter.type).toBe('peaking');
    expect(eq.highFilter.type).toBe('highshelf');
    expect(eq.highFilter.frequency.value).toBe(EQ_HIGH_FREQ_HZ);

    // Enable EQ with Bass +6 dB, Mid -4.5 dB @ 1200 Hz, Treble +99 dB (clamped to +15 dB)
    eq.apply(
      {
        enabled: true,
        params: { low: 6, mid: -4.5, midFreq: 1200, high: 99 },
      },
      true,
    );

    expect(eq.isEnabled).toBe(true);
    expect(eq.lowFilter.gain.value).toBeCloseTo(6, 4);
    expect(eq.midFilter.gain.value).toBeCloseTo(-4.5, 4);
    expect(eq.midFilter.frequency.value).toBeCloseTo(1200, 4);
    expect(eq.highFilter.gain.value).toBeCloseTo(EQ_MAX_GAIN_DB, 4);

    // Disabling EQ sets effective filter gains to 0 dB while preserving stored params
    eq.apply(
      {
        enabled: false,
        params: { low: -40, mid: -4.5, midFreq: 1200, high: 8 },
      },
      true,
    );
    expect(eq.isEnabled).toBe(false);
    expect(eq.currentParams.low).toBe(EQ_MIN_GAIN_DB);
    expect(eq.lowFilter.gain.value).toBeCloseTo(0, 4);
    expect(eq.midFilter.gain.value).toBeCloseTo(0, 4);
    expect(eq.highFilter.gain.value).toBeCloseTo(0, 4);
  });

  it('2. configures Reverb wet/dry mix, decay, and pre-delay and reuses cached impulse responses', () => {
    const ctx = new FakeAudioContext();
    const reverb = new ReverbEffectNode(ctx as unknown as BaseAudioContext);

    // Initially disabled: dry = 1, wet = 0
    expect(reverb.isEnabled).toBe(false);
    expect(reverb.dryGain.gain.value).toBeCloseTo(1, 4);
    expect(reverb.wetGain.gain.value).toBeCloseTo(0, 4);

    // Enable with mix = 0.4, decay = 2.0s, preDelay = 0.03s
    reverb.apply(
      {
        enabled: true,
        params: { mix: 0.4, decay: 2.0, preDelay: 0.03 },
      },
      true,
    );

    expect(reverb.isEnabled).toBe(true);
    expect(reverb.wetGain.gain.value).toBeCloseTo(0.4, 4);
    expect(reverb.dryGain.gain.value).toBeCloseTo(1 - 0.4 * 0.45, 4);
    expect(reverb.preDelayNode.delayTime.value).toBeCloseTo(0.03, 4);
    expect(reverb.convolver.buffer).not.toBeNull();
    expect(reverb.irGenerationCount).toBe(1);

    // Moving mix slider or micro-adjusting decay within the same 0.1s bucket must NOT regenerate the IR
    reverb.apply(
      {
        enabled: true,
        params: { mix: 0.65, decay: 2.02, preDelay: 0.04 },
      },
      true,
    );
    expect(reverb.irGenerationCount).toBe(1);
    expect(reverb.wetGain.gain.value).toBeCloseTo(0.65, 4);

    // Disable reverb -> wet returns to 0, dry returns to 1
    reverb.apply(
      {
        enabled: false,
        params: { mix: 0.65, decay: 2.0, preDelay: 0.04 },
      },
      true,
    );
    expect(reverb.wetGain.gain.value).toBeCloseTo(0, 4);
    expect(reverb.dryGain.gain.value).toBeCloseTo(1, 4);
  });

  it('3. configures Delay time, feedback, and wet/dry mix while clamping feedback to prevent runaway instability', () => {
    const ctx = new FakeAudioContext();
    const delay = new DelayEffectNode(ctx as unknown as BaseAudioContext);

    // Enable with delay time 0.4s, excessive feedback 1.5 (must clamp to 0.85), mix 0.5
    delay.apply(
      {
        enabled: true,
        params: { time: 0.4, feedback: 1.5, mix: 0.5 },
      },
      true,
    );

    expect(delay.isEnabled).toBe(true);
    expect(delay.delayNode.delayTime.value).toBeCloseTo(0.4, 4);
    expect(delay.feedbackGain.gain.value).toBeCloseTo(DELAY_MAX_FEEDBACK, 4);
    expect(delay.wetGain.gain.value).toBeCloseTo(0.5, 4);
    expect(delay.dryGain.gain.value).toBeCloseTo(1 - 0.5 * 0.35, 4);

    // Disabling delay zeroes wet and feedback gains
    delay.apply(
      {
        enabled: false,
        params: { time: 0.4, feedback: 0.6, mix: 0.5 },
      },
      true,
    );
    expect(delay.wetGain.gain.value).toBeCloseTo(0, 4);
    expect(delay.feedbackGain.gain.value).toBeCloseTo(0, 4);
    expect(delay.dryGain.gain.value).toBeCloseTo(1, 4);
  });

  it('4. calculates equal-power crossfades between two clips with constant summed power (no volume dip)', () => {
    const base = makeBaseProject();
    const { project: p1, clip: clipA } = addClipFromAsset(
      base,
      'trk_1',
      { id: 'ast_a', fileName: 'song-a.wav', durationSec: 6.0 },
      { timelineStart: 0 },
    );
    const { project: p2, clip: clipB } = addClipFromAsset(
      p1,
      'trk_1',
      { id: 'ast_b', fileName: 'song-b.wav', durationSec: 6.0 },
      { timelineStart: 6.0 },
    );

    // Apply a 2.0s crossfade (defaults to equalPower and aligns trailing clip to overlap by 2.0s)
    const xfade = applyCrossfadeBetweenClips(p2, clipA.id, clipB.id, {
      durationSec: 2.0,
    });
    expect(xfade).not.toBeNull();
    expect(xfade!.curve).toBe('equalPower');
    expect(xfade!.crossfadeDurationSec).toBe(2.0);

    const updatedA = xfade!.project.clips[clipA.id]!;
    const updatedB = xfade!.project.clips[clipB.id]!;

    // Clip A ends at 6.0s; Clip B is shifted to start at 4.0s (2.0s overlap from 4.0s..6.0s)
    expect(updatedA.fadeOut).toEqual({ duration: 2.0, curve: 'equalPower' });
    expect(updatedB.start).toBe(4.0);
    expect(updatedB.fadeIn).toEqual({ duration: 2.0, curve: 'equalPower' });

    // Verify findTrackTransitionPairs recognizes the active crossfade
    const pairs = findTrackTransitionPairs(xfade!.project, 'trk_1');
    expect(pairs).toHaveLength(1);
    expect(pairs[0]?.isCrossfaded).toBe(true);
    expect(pairs[0]?.overlapDurationSec).toBe(2.0);

    // Verify constant power across the entire 2.0s crossfade window [4.0s..6.0s]:
    // gainA^2 + gainB^2 === sin^2 + cos^2 === 1.0 (no 3 dB dip at the midpoint!)
    for (const frac of [0, 0.25, 0.5, 0.75, 1]) {
      const timelineT = 4.0 + frac * 2.0;
      const gainA = clipEnvelopeAt(updatedA, timelineT - updatedA.start);
      const gainB = clipEnvelopeAt(updatedB, timelineT - updatedB.start);
      const summedPower = gainA * gainA + gainB * gainB;
      expect(summedPower).toBeCloseTo(1.0, 5);
    }
    // Midpoint amplitude of each equal-power curve is sin(pi/4) ≈ 0.7071 (vs 0.5 for linear)
    expect(curveValue('equalPower', 0.5)).toBeCloseTo(Math.SQRT1_2, 4);
  });

  it('5. schedules smooth equal-power fade-in and fade-out automation and generates visual curve SVG paths', async () => {
    const ctx = new FakeAudioContext();
    const engine = new AudioEngine({
      loadAssetBlob: vi.fn(async () => fakeAudioBlob(6.0)),
      createContext: () => ctx as unknown as BaseAudioContext,
      startLeadSec: 0.05,
      lookaheadSec: 5.0,
      autoTick: false,
    });

    const base = makeBaseProject();
    const { project: withClip, clip } = addClipFromAsset(
      base,
      'trk_1',
      { id: 'ast_1', fileName: 'pad.wav', durationSec: 4.0 },
      { timelineStart: 0 },
    );
    const updated = validateAndUpdateClipProperties(
      clip,
      {
        fadeInDuration: 1.0,
        fadeInCurve: 'equalPower',
        fadeOutDuration: 1.0,
        fadeOutCurve: 'equalPower',
      },
      4.0,
    );
    expect(updated.valid).toBe(true);

    engine.setProject({
      ...withClip,
      clips: { [clip.id]: updated.clip! },
    });

    await engine.play();
    const voice = engine.getScheduler()?.getVoice(clip.id)!;
    const when = voice.when;
    const param = voice.gainParam as unknown as FakeGainNode['gain'];

    // Midpoint of 1.0s equal-power fade-in is ~0.7071
    expect(param.valueAtTime(when + 0.5)).toBeCloseTo(Math.SQRT1_2, 2);
    // Midpoint of 1.0s equal-power fade-out (t = 3.5s) is ~0.7071
    expect(param.valueAtTime(when + 3.5)).toBeCloseTo(Math.SQRT1_2, 2);

    const svgPaths = buildFadeCurveSvgPaths({
      fadeInPct: 25,
      fadeInCurve: 'equalPower',
      fadeOutPct: 25,
      fadeOutCurve: 'equalPower',
    });
    expect(svgPaths.fadeInLinePath).toContain('M 0.00 100.00');
    expect(svgPaths.fadeOutLinePath).toContain('M 75.00 0.00');

    engine.dispose();
  });

  it('6. cleans up EffectChain and TrackNode audio graph connections on disposal without duplicate nodes', () => {
    const ctx = new FakeAudioContext();
    const chain = new EffectChain(ctx as unknown as BaseAudioContext);

    const initialFilterCount = ctx.biquadFilters.length;
    const initialDelayCount = ctx.delays.length;
    const initialConvolverCount = ctx.convolvers.length;

    // Repeated setEffects updates in place without creating new Web Audio nodes
    chain.setEffects([
      { ...createDefaultEqEffect(), enabled: true, params: { low: 4, mid: 2, midFreq: 1000, high: 3 } },
      { ...createDefaultReverbEffect(), enabled: true, params: { mix: 0.3, decay: 1.5, preDelay: 0.02 } },
      { ...createDefaultDelayEffect(), enabled: true, params: { time: 0.3, feedback: 0.4, mix: 0.3 } },
    ]);
    chain.setEffects([
      { ...createDefaultEqEffect(), enabled: false },
      { ...createDefaultReverbEffect(), enabled: false },
      { ...createDefaultDelayEffect(), enabled: false },
    ]);

    expect(ctx.biquadFilters.length).toBe(initialFilterCount);
    expect(ctx.delays.length).toBe(initialDelayCount);
    expect(ctx.convolvers.length).toBe(initialConvolverCount);

    chain.dispose();
    expect(ctx.biquadFilters[0]?.disconnected).toBe(true);
    expect(ctx.delays[0]?.disconnected).toBe(true);
    expect(ctx.convolvers[0]?.disconnected).toBe(true);
  });

  it('7. persists track and master effects, fades, and crossfades in IndexedDB and plays back with multiple effects enabled', async () => {
    const created = await projectRepo.createProject({ name: 'M5 Full Mix Persistence' });
    const trackId = created.tracks[0]!.id;

    const { project: p1, clip: clip1 } = addClipFromAsset(
      created,
      trackId,
      { id: 'ast_1', fileName: 'part1.wav', durationSec: 4.0 },
      { timelineStart: 0 },
    );
    const { project: p2, clip: clip2 } = addClipFromAsset(
      p1,
      trackId,
      { id: 'ast_2', fileName: 'part2.wav', durationSec: 4.0 },
      { timelineStart: 4.0 },
    );

    const xfade = applyCrossfadeBetweenClips(p2, clip1.id, clip2.id, {
      durationSec: 1.0,
      curve: 'equalPower',
    })!;

    const trackEffects = normalizeEffectChainSpecs([
      {
        id: 'fx_eq_trk',
        type: 'eq',
        enabled: true,
        params: { low: 5, mid: -2, midFreq: 900, high: 4 },
      },
      {
        id: 'fx_dly_trk',
        type: 'delay',
        enabled: true,
        params: { time: 0.25, feedback: 0.45, mix: 0.3 },
      },
    ]);

    const masterEffects = normalizeEffectChainSpecs([
      {
        id: 'fx_rev_mst',
        type: 'reverb',
        enabled: true,
        params: { mix: 0.35, decay: 2.2, preDelay: 0.025 },
      },
    ]);

    const projectToSave: ProjectRecord = {
      ...xfade.project,
      tracks: xfade.project.tracks.map((t) =>
        t.id === trackId ? { ...t, effects: trackEffects } : t,
      ),
      master: {
        ...xfade.project.master,
        effects: masterEffects,
      },
    };

    await projectRepo.saveProject(projectToSave);

    // Reload from IndexedDB
    const reloaded = await projectRepo.getProject(created.id);
    expect(reloaded).toBeDefined();
    expect(reloaded!.clips[clip1.id]?.fadeOut).toEqual({
      duration: 1.0,
      curve: 'equalPower',
    });
    expect(reloaded!.clips[clip2.id]?.fadeIn).toEqual({
      duration: 1.0,
      curve: 'equalPower',
    });
    expect(reloaded!.tracks[0]?.effects).toHaveLength(3);
    expect(reloaded!.master.effects).toHaveLength(3);

    // Load into AudioEngine and verify playback with multiple effects enabled across track and master
    const ctx = new FakeAudioContext();
    const engine = new AudioEngine({
      loadAssetBlob: vi.fn(async () => fakeAudioBlob(4.0)),
      createContext: () => ctx as unknown as BaseAudioContext,
      startLeadSec: 0.05,
      lookaheadSec: 4.0,
      autoTick: false,
    });

    engine.setProject(reloaded!);
    await engine.play();

    expect(engine.getState()).toBe('playing');
    const trackNode = engine.getTrackNode(trackId);
    expect(trackNode?.effectChain.eq.isEnabled).toBe(true);
    expect(trackNode?.effectChain.eq.currentParams.low).toBe(5);
    expect(trackNode?.effectChain.delay.isEnabled).toBe(true);
    expect(trackNode?.effectChain.delay.currentParams.time).toBe(0.25);

    const masterChain = engine.getMasterEffectChain();
    expect(masterChain?.reverb.isEnabled).toBe(true);
    expect(masterChain?.reverb.currentParams.mix).toBe(0.35);

    // Dynamically toggle an effect during active playback without restarting sources
    const sourceCountBefore = ctx.sources.length;
    engine.setMasterEffects(
      normalizeEffectChainSpecs([
        {
          id: 'fx_rev_mst',
          type: 'reverb',
          enabled: false,
          params: { mix: 0.35, decay: 2.2, preDelay: 0.025 },
        },
      ]),
    );
    expect(ctx.sources.length).toBe(sourceCountBefore);
    expect(masterChain?.reverb.isEnabled).toBe(false);

    engine.dispose();
  });
});
