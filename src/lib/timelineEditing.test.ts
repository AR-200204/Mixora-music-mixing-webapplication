import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MixoraDatabase } from '@/db/database';
import { ProjectRepository } from '@/db/projectRepo';
import { AudioAssetService } from '@/db/audioAssetService';
import { AudioEngine } from '@/audio-engine/AudioEngine';
import {
  FakeAudioContext,
  fakeAudioBlob,
} from '@/audio-engine/testing/FakeAudioContext';
import { createSineWavArrayBuffer } from '@/audio/testFixtures';
import { computeProjectDurationSec, createProjectRecord } from '@/lib/projectFactory';
import {
  addClipFromAsset,
  canSplitClipAtPlayhead,
  deleteClipFromProject,
  getClipSourceBounds,
  moveClipInProject,
  sliceWaveformPeaksForClip,
  splitClipAtPlayhead,
  trimClipLeftInProject,
  trimClipRightInProject,
  validateAndUpdateClipProperties,
} from '@/lib/timelineEditing';
import { TimelineHistoryManager } from '@/lib/timelineHistory';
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
  const base = createProjectRecord({ name: 'M4 Timeline Project' }, { id: 'prj_m4', now: 1000 });
  return {
    ...base,
    tracks: [makeTrack('trk_1', 'Main Mix'), makeTrack('trk_2', 'Track 2')],
    simple: { mainTrackId: 'trk_1' },
  };
}

describe('Mixora M4 — Timeline Editing, Clip Arrangement, Undo/Redo, Persistence & Playback', () => {
  let testDb: MixoraDatabase;
  let projectRepo: ProjectRepository;
  let assetService: AudioAssetService;

  beforeEach(() => {
    testDb = new MixoraDatabase(
      `mixora_m4_test_${Date.now()}_${Math.random().toString(36).slice(2)}`,
    );
    projectRepo = new ProjectRepository(testDb);
    assetService = new AudioAssetService(testDb, async () => ({
      durationSec: 6.0,
      sampleRate: 44100,
      channels: 2,
      peaks: [0.1, 0.2, 0.4, 0.6, 0.8, 1.0],
    }));
  });

  afterEach(async () => {
    await testDb.delete();
  });

  it('1. adds a clip from an audio asset with correct defaults and updates project duration', () => {
    const project = makeBaseProject();
    const { project: next, clip } = addClipFromAsset(
      project,
      'trk_1',
      { id: 'ast_1', fileName: 'intro-beat.wav', durationSec: 4.5 },
      { timelineStart: 1.5 },
    );

    expect(clip.assetId).toBe('ast_1');
    expect(clip.trackId).toBe('trk_1');
    expect(clip.start).toBe(1.5);
    expect(clip.offset).toBe(0);
    expect(clip.duration).toBe(4.5);
    expect(clip.gain).toBe(1);
    expect(clip.fadeIn.duration).toBe(0);
    expect(clip.fadeOut.duration).toBe(0);

    const bounds = getClipSourceBounds(clip);
    expect(bounds).toEqual({ sourceStart: 0, sourceEnd: 4.5 });
    expect(computeProjectDurationSec(next.clips)).toBe(6.0);
  });

  it('2. moves clips horizontally and between tracks while preventing negative start times', () => {
    const base = makeBaseProject();
    const { project: withClip, clip } = addClipFromAsset(
      base,
      'trk_1',
      { id: 'ast_1', fileName: 'synth.wav', durationSec: 3.0 },
      { timelineStart: 2.0 },
    );

    // Move horizontally to 4.25s and across to trk_2
    const moved = moveClipInProject(withClip, clip.id, {
      start: 4.25,
      trackId: 'trk_2',
    });
    expect(moved.clips[clip.id]?.start).toBe(4.25);
    expect(moved.clips[clip.id]?.trackId).toBe('trk_2');
    expect(computeProjectDurationSec(moved.clips)).toBe(7.25);

    // Negative start position is clamped to 0
    const clamped = moveClipInProject(moved, clip.id, { start: -5.0 });
    expect(clamped.clips[clip.id]?.start).toBe(0);
  });

  it('3. trims clip beginnings (left edge) and endings (right edge) non-destructively and slices waveform peaks', () => {
    const base = makeBaseProject();
    const assetPeaks = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0];
    const { project: withClip, clip } = addClipFromAsset(
      base,
      'trk_1',
      { id: 'ast_1', fileName: 'lead.wav', durationSec: 5.0 },
      { timelineStart: 1.0 },
    );

    // Trim left edge forward by 1.0s (new timelineStart = 2.0s)
    // Expect timelineStart = 2.0s, sourceStart (offset) = 1.0s, duration = 4.0s, sourceEnd = 5.0s
    const trimmedLeft = trimClipLeftInProject(withClip, clip.id, 2.0);
    const afterLeft = trimmedLeft.clips[clip.id]!;
    expect(afterLeft.start).toBe(2.0);
    expect(afterLeft.offset).toBe(1.0);
    expect(afterLeft.duration).toBe(4.0);
    expect(getClipSourceBounds(afterLeft)).toEqual({ sourceStart: 1.0, sourceEnd: 5.0 });

    // Trim right edge down to 2.0s duration (sourceEnd = 1.0 + 2.0 = 3.0s)
    const trimmedRight = trimClipRightInProject(trimmedLeft, clip.id, 2.0, 5.0);
    const afterRight = trimmedRight.clips[clip.id]!;
    expect(afterRight.start).toBe(2.0);
    expect(afterRight.offset).toBe(1.0);
    expect(afterRight.duration).toBe(2.0);
    expect(getClipSourceBounds(afterRight)).toEqual({ sourceStart: 1.0, sourceEnd: 3.0 });

    // Prevent zero/negative length when trimming past bounds
    const clampedZero = trimClipRightInProject(trimmedRight, clip.id, -3.0, 5.0);
    expect(clampedZero.clips[clip.id]!.duration).toBeGreaterThanOrEqual(0.1);

    const clampedLeftPastEnd = trimClipLeftInProject(trimmedRight, clip.id, 99.0);
    expect(clampedLeftPastEnd.clips[clip.id]!.duration).toBeGreaterThanOrEqual(0.1);

    // Waveform peak slicing reflects the trimmed window [1.0s..3.0s] out of 5.0s (indices 2..6 of 10)
    const slicedPeaks = sliceWaveformPeaksForClip(
      assetPeaks,
      5.0,
      afterRight.offset,
      afterRight.duration,
    );
    expect(slicedPeaks).toEqual([0.3, 0.4, 0.5, 0.6]);
  });

  it('4. splits a selected clip at the playhead into two contiguous clips preserving offsets, volume, and fades', () => {
    const base = makeBaseProject();
    const { project: withClip, clip } = addClipFromAsset(
      base,
      'trk_1',
      { id: 'ast_1', fileName: 'vocal.wav', durationSec: 6.0 },
      {
        timelineStart: 1.0,
        sourceStart: 0.5,
        sourceEnd: 5.5, // duration = 5.0, timeline 1.0..6.0
        gain: 0.85,
        fadeInSec: 0.5,
        fadeOutSec: 0.75,
      },
    );

    // Playhead outside clip (0.5s or 6.5s) cannot split
    expect(canSplitClipAtPlayhead(clip, 0.5)).toBe(false);
    expect(canSplitClipAtPlayhead(clip, 6.5)).toBe(false);
    expect(splitClipAtPlayhead(withClip, clip.id, 0.5)).toBeNull();

    // Playhead inside clip at timeline t = 3.0s (2.0s into the clip)
    expect(canSplitClipAtPlayhead(clip, 3.0)).toBe(true);
    const split = splitClipAtPlayhead(withClip, clip.id, 3.0, {
      rightClipId: 'clp_right',
    });
    expect(split).not.toBeNull();

    const { leftClip, rightClip, project: afterSplit } = split!;
    expect(Object.keys(afterSplit.clips)).toHaveLength(2);

    // Left clip: timeline 1.0..3.0 (duration 2.0), source 0.5..2.5, keeps fadeIn 0.5s, fadeOut 0s at cut
    expect(leftClip.assetId).toBe('ast_1');
    expect(leftClip.start).toBe(1.0);
    expect(leftClip.duration).toBe(2.0);
    expect(leftClip.offset).toBe(0.5);
    expect(leftClip.gain).toBe(0.85);
    expect(leftClip.fadeIn.duration).toBe(0.5);
    expect(leftClip.fadeOut.duration).toBe(0);

    // Right clip: timeline 3.0..6.0 (duration 3.0), source 2.5..5.5, fadeIn 0s at cut, keeps fadeOut 0.75s
    expect(rightClip.assetId).toBe('ast_1');
    expect(rightClip.start).toBe(3.0);
    expect(rightClip.duration).toBe(3.0);
    expect(rightClip.offset).toBe(2.5);
    expect(rightClip.gain).toBe(0.85);
    expect(rightClip.fadeIn.duration).toBe(0);
    expect(rightClip.fadeOut.duration).toBe(0.75);

    // Contiguous without gap or unintended overlap
    expect(leftClip.start + leftClip.duration).toBe(rightClip.start);
    expect(leftClip.offset + leftClip.duration).toBe(rightClip.offset);
  });

  it('5. deletes a timeline clip while preserving its original audio asset in IndexedDB', async () => {
    const createdProject = await projectRepo.createProject({ name: 'Delete Clip Test' });
    const wavFile = new File([createSineWavArrayBuffer({ durationSec: 0.4 })], 'keep-me.wav', {
      type: 'audio/wav',
    });
    const asset = await assetService.importAudioFile(createdProject.id, wavFile);

    const { project: withClip, clip } = addClipFromAsset(
      createdProject,
      createdProject.tracks[0]!.id,
      asset,
      { timelineStart: 0 },
    );
    await projectRepo.saveProject(withClip);

    const afterDelete = deleteClipFromProject(withClip, clip.id);
    await projectRepo.saveProject(afterDelete);

    expect(Object.keys(afterDelete.clips)).toHaveLength(0);
    // Original audio asset in IndexedDB must remain untouched
    const remainingAssets = await assetService.listProjectAssets(createdProject.id);
    expect(remainingAssets).toHaveLength(1);
    expect(remainingAssets[0]?.id).toBe(asset.id);
  });

  it('6. supports undo and redo across discrete edits and coalesced drag/trim gestures', () => {
    const initial = makeBaseProject();
    const history = new TimelineHistoryManager(initial);

    // 1) Discrete edit: Add clip
    const { project: step1, clip } = addClipFromAsset(
      initial,
      'trk_1',
      { id: 'ast_1', fileName: 'drums.wav', durationSec: 4.0 },
      { timelineStart: 0 },
    );
    history.commit(step1, 'Add clip');
    expect(history.getSnapshot().canUndo).toBe(true);
    expect(history.getSnapshot().undoCount).toBe(1);

    // 2) Continuous drag gesture with multiple intermediate mousemove frames -> must record only 1 history entry
    history.beginGesture('Move clip');
    const dragFrame1 = moveClipInProject(history.getPresent(), clip.id, { start: 0.5 });
    history.updateGesture(dragFrame1);
    const dragFrame2 = moveClipInProject(history.getPresent(), clip.id, { start: 1.25 });
    history.updateGesture(dragFrame2);
    const dragFrame3 = moveClipInProject(history.getPresent(), clip.id, { start: 2.0 });
    history.updateGesture(dragFrame3);
    history.commitGesture();

    expect(history.getSnapshot().undoCount).toBe(2);
    expect(history.getPresent().clips[clip.id]?.start).toBe(2.0);

    // 3) Discrete edit: Split clip
    const splitRes = splitClipAtPlayhead(history.getPresent(), clip.id, 4.0)!;
    history.commit(splitRes.project, 'Split clip');
    expect(Object.keys(history.getPresent().clips)).toHaveLength(2);
    expect(history.getSnapshot().undoCount).toBe(3);

    // Undo Split -> back to 1 clip at start = 2.0
    const afterUndoSplit = history.undo()!;
    expect(Object.keys(afterUndoSplit.clips)).toHaveLength(1);
    expect(afterUndoSplit.clips[clip.id]?.start).toBe(2.0);

    // Undo Move -> back to 1 clip at start = 0 (all 3 drag frames undone in one step!)
    const afterUndoMove = history.undo()!;
    expect(afterUndoMove.clips[clip.id]?.start).toBe(0);

    // Undo Add -> back to 0 clips
    const afterUndoAdd = history.undo()!;
    expect(Object.keys(afterUndoAdd.clips)).toHaveLength(0);
    expect(history.getSnapshot().canUndo).toBe(false);
    expect(history.getSnapshot().canRedo).toBe(true);

    // Redo Add & Redo Move
    history.redo();
    const afterRedoMove = history.redo()!;
    expect(afterRedoMove.clips[clip.id]?.start).toBe(2.0);
  });

  it('7. validates clip properties in the inspector and rejects invalid bounds', () => {
    const base = makeBaseProject();
    const { clip } = addClipFromAsset(
      base,
      'trk_1',
      { id: 'ast_1', fileName: 'pad.wav', durationSec: 5.0 },
      { timelineStart: 0 },
    );

    // Empty name
    expect(
      validateAndUpdateClipProperties(clip, { name: '   ' }, 5.0).valid,
    ).toBe(false);

    // Negative timeline start
    expect(
      validateAndUpdateClipProperties(clip, { timelineStart: -1 }, 5.0).valid,
    ).toBe(false);

    // sourceStart >= sourceEnd
    const inverted = validateAndUpdateClipProperties(
      clip,
      { sourceStart: 3.0, sourceEnd: 2.0 },
      5.0,
    );
    expect(inverted.valid).toBe(false);
    expect(inverted.error).toMatch(/less than source end/i);

    // sourceEnd exceeding asset duration
    const pastAsset = validateAndUpdateClipProperties(
      clip,
      { sourceStart: 0, sourceEnd: 8.0 },
      5.0,
    );
    expect(pastAsset.valid).toBe(false);
    expect(pastAsset.error).toMatch(/cannot exceed original file duration/i);

    // Fades exceeding duration
    const excessiveFades = validateAndUpdateClipProperties(
      clip,
      { sourceStart: 0, sourceEnd: 2.0, fadeInDuration: 1.5, fadeOutDuration: 1.0 },
      5.0,
    );
    expect(excessiveFades.valid).toBe(false);
    expect(excessiveFades.error).toMatch(/cannot exceed clip duration/i);

    // Valid property update
    const validUpdate = validateAndUpdateClipProperties(
      clip,
      {
        name: 'Warm Pad Chorus',
        timelineStart: 2.5,
        sourceStart: 0.5,
        sourceEnd: 4.5,
        gain: 0.9,
        fadeInDuration: 0.5,
        fadeOutDuration: 0.5,
      },
      5.0,
    );
    expect(validUpdate.valid).toBe(true);
    expect(validUpdate.clip?.name).toBe('Warm Pad Chorus');
    expect(validUpdate.clip?.start).toBe(2.5);
    expect(validUpdate.clip?.offset).toBe(0.5);
    expect(validUpdate.clip?.duration).toBe(4.0);
    expect(validUpdate.clip?.gain).toBe(0.9);
  });

  it('8. persists timeline edits in IndexedDB and integrates live edits with AudioEngine playback without duplicate voices', async () => {
    const created = await projectRepo.createProject({ name: 'M4 Live Engine Persistence' });
    const trackId = created.tracks[0]!.id;

    // Add a 6s clip starting at 0s
    const { project: withClip, clip } = addClipFromAsset(
      created,
      trackId,
      { id: 'ast_1', fileName: 'loop.wav', durationSec: 6.0 },
      { timelineStart: 0 },
    );

    // Trim left to sourceStart=1.0, timelineStart=0.5, duration=4.0
    const trimmed = trimClipRightInProject(
      trimClipLeftInProject(withClip, clip.id, 0.5),
      clip.id,
      4.0,
      6.0,
    );
    // Split at timeline t=2.5s
    const split = splitClipAtPlayhead(trimmed, clip.id, 2.5, { rightClipId: 'clp_2' })!;
    await projectRepo.saveProject(split.project);

    // Reload from IndexedDB and verify clips survived
    const reloaded = await projectRepo.getProject(created.id);
    expect(reloaded).toBeDefined();
    expect(Object.keys(reloaded!.clips)).toHaveLength(2);
    expect(reloaded!.clips[clip.id]?.offset).toBe(0.5);
    expect(reloaded!.clips[clip.id]?.duration).toBe(2.0);
    expect(reloaded!.clips.clp_2?.start).toBe(2.5);
    expect(reloaded!.clips.clp_2?.offset).toBe(2.5);

    // Verify AudioEngine schedules the edited clips accurately and handles live deletion during playback
    const ctx = new FakeAudioContext();
    const engine = new AudioEngine({
      loadAssetBlob: vi.fn(async () => fakeAudioBlob(6.0)),
      createContext: () => ctx as unknown as BaseAudioContext,
      startLeadSec: 0.05,
      lookaheadSec: 5.0,
      autoTick: false,
    });

    engine.setProject(reloaded!);
    await engine.play();

    expect(engine.getDebugInfo().activeClipIds.sort()).toEqual([clip.id, 'clp_2'].sort());

    // Delete the second clip while playing -> its active voice is immediately stopped and removed
    const afterDeleteSecond = deleteClipFromProject(reloaded!, 'clp_2');
    engine.setProject(afterDeleteSecond);

    expect(engine.getDebugInfo().activeClipIds).toEqual([clip.id]);
    engine.dispose();
  });
});
