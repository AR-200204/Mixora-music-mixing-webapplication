import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/db/database';
import { areProjectsEquivalent, projectRepo } from '@/db/projectRepo';
import { createProjectRecord } from '@/lib/projectFactory';
import {
  adoptProjectBpmIfEmpty,
  assessBpmCompatibility,
  beatsToSeconds,
  computeTapTempo,
  generateBeatGridLines,
  getBeatCrossfadePresets,
  getProjectBeatGrid,
  secondsPerBeat,
  secondsToBeats,
  snapTimeToBeatGrid,
} from '@/lib/beatGrid';
import {
  addClipFromAsset,
  alignClipToBeatInProject,
  applyCrossfadeBetweenClips,
  trimClipLeftInProject,
  trimClipRightInProject,
  updateClipTempoInProject,
  updateProjectBeatGridInProject,
} from '@/lib/timelineEditing';
import { switchProjectEditorMode } from '@/lib/simpleMode';
import { TimelineHistoryManager } from '@/lib/timelineHistory';
import type { AudioAssetRecord } from '@/types/project';

function makeAsset(overrides: Partial<AudioAssetRecord> = {}): AudioAssetRecord {
  return {
    id: overrides.id ?? 'ast_1',
    projectId: overrides.projectId ?? 'prj_test',
    fileName: overrides.fileName ?? 'song.wav',
    mimeType: 'audio/wav',
    format: 'WAV',
    durationSec: overrides.durationSec ?? 12,
    sampleRate: 44100,
    channels: 2,
    byteSize: 1024,
    createdAt: Date.now(),
    fingerprint: 'fp_1',
    peaks: [0.4, 0.8, 0.5, 0.9],
    detectedBpm: overrides.detectedBpm ?? 120,
    bpmConfidence: overrides.bpmConfidence ?? 0.95,
    manualBpm: overrides.manualBpm ?? null,
    firstBeatOffsetSec: overrides.firstBeatOffsetSec ?? 0,
  };
}

describe('M8.2–M8.5 Beat Grid, Snapping, Alignment & Persistence', () => {
  beforeEach(async () => {
    await db.projects.clear();
    await db.audioAssets.clear();
  });

  it('computes beat/second conversions and zoom-adaptive beat grid lines accurately', () => {
    expect(secondsPerBeat(120)).toBeCloseTo(0.5, 5);
    expect(secondsPerBeat(100)).toBeCloseTo(0.6, 5);
    expect(beatsToSeconds(4, 120)).toBeCloseTo(2.0, 3);
    expect(secondsToBeats(3.0, 100)).toBeCloseTo(5.0, 3);

    // Zoomed out (pxPerSec = 20 at 120 BPM => beatPx = 10 < 18): bars only
    const zoomedOut = generateBeatGridLines({
      durationSec: 16,
      bpm: 120,
      beatsPerBar: 4,
      pxPerSec: 20,
    });
    expect(zoomedOut.every((l) => l.kind === 'bar')).toBe(true);
    expect(zoomedOut.length).toBeGreaterThan(2);

    // Medium zoom (pxPerSec = 64 at 120 BPM => beatPx = 32): bars + beats
    const medium = generateBeatGridLines({
      durationSec: 4,
      bpm: 120,
      beatsPerBar: 3,
      pxPerSec: 64,
    });
    expect(medium.some((l) => l.kind === 'bar')).toBe(true);
    expect(medium.some((l) => l.kind === 'beat')).toBe(true);
    expect(medium.some((l) => l.kind === 'subdivision')).toBe(false);
    // In 3/4 at 120 BPM, bar 2 starts at 1.5s
    const bar2 = medium.find((l) => l.kind === 'bar' && l.barNumber === 2);
    expect(bar2?.timeSec).toBeCloseTo(1.5, 3);

    // High zoom (pxPerSec = 240 at 120 BPM => beatPx = 120): includes quarter-beat subdivisions
    const zoomedIn = generateBeatGridLines({
      durationSec: 2,
      bpm: 120,
      beatsPerBar: 4,
      pxPerSec: 240,
    });
    expect(zoomedIn.some((l) => l.kind === 'subdivision')).toBe(true);
  });

  it('computes Tap Tempo from tap intervals and resets after long pauses', () => {
    // 500 ms interval = 120 BPM
    expect(computeTapTempo([1000, 1500, 2000, 2500])).toBeCloseTo(120, 1);
    // 600 ms interval = 100 BPM, with an earlier stale tap > 2s before
    expect(computeTapTempo([0, 4000, 4600, 5200])).toBeCloseTo(100, 1);
    // Single tap returns null
    expect(computeTapTempo([1000])).toBeNull();
  });

  it('adopts the first song BPM automatically when empty, but never overwrites when clips exist', () => {
    const project = createProjectRecord({ name: 'Auto BPM Adopt' });
    expect(getProjectBeatGrid(project).bpm).toBe(120);

    const songA = makeAsset({ id: 'ast_a', fileName: 'songA.wav', detectedBpm: 100 });
    const songB = makeAsset({ id: 'ast_b', fileName: 'songB.wav', detectedBpm: 128 });

    const { project: afterFirst } = addClipFromAsset(project, project.tracks[0]!.id, songA);
    expect(getProjectBeatGrid(afterFirst).bpm).toBe(100);

    // Adding a second song must NOT overwrite project BPM
    const { project: afterSecond } = addClipFromAsset(afterFirst, afterFirst.tracks[0]!.id, songB, {
      timelineStart: 12,
    });
    expect(getProjectBeatGrid(afterSecond).bpm).toBe(100);

    // Direct helper check
    const direct = adoptProjectBpmIfEmpty(afterFirst, songB);
    expect(direct.adoptedBpm).toBeNull();
  });

  it('snaps to bar, beat, half-beat, quarter-beat, respects disabled state and Alt bypass', () => {
    const settings = {
      bpm: 120, // 0.5s per beat, 2.0s per bar
      beatsPerBar: 4,
      showGrid: true,
      snapEnabled: true,
      snapDivision: 'beat' as const,
    };

    expect(snapTimeToBeatGrid(1.18, settings)).toBeCloseTo(1.0, 3);
    expect(snapTimeToBeatGrid(1.32, settings)).toBeCloseTo(1.5, 3);
    // Alt bypass preserves exact position
    expect(snapTimeToBeatGrid(1.18, settings, { bypass: true })).toBeCloseTo(1.18, 3);
    // Disabled preserves exact position
    expect(snapTimeToBeatGrid(1.18, { ...settings, snapEnabled: false })).toBeCloseTo(1.18, 3);
    // Bar division snaps to multiples of 2.0s
    expect(snapTimeToBeatGrid(1.6, { ...settings, snapDivision: 'bar' })).toBeCloseTo(2.0, 3);
    // Half-beat snaps to 0.25s
    expect(snapTimeToBeatGrid(0.64, { ...settings, snapDivision: 'half-beat' })).toBeCloseTo(
      0.75,
      3,
    );
    // Quarter-beat snaps to 0.125s
    expect(
      snapTimeToBeatGrid(0.36, { ...settings, snapDivision: 'quarter-beat' }),
    ).toBeCloseTo(0.375, 3);
  });

  it('aligns a clip to the beat grid using firstBeatOffsetSec and supports undo/redo', () => {
    let project = createProjectRecord({ name: 'Align Test' });
    project = {
      ...project,
      beatGrid: {
        bpm: 120, // 0.5s beat
        beatsPerBar: 4,
        showGrid: true,
        snapEnabled: true,
        snapDivision: 'beat',
      },
    };
    const asset = makeAsset({
      id: 'ast_offset',
      detectedBpm: 120,
      firstBeatOffsetSec: 0.2,
    });
    const added = addClipFromAsset(project, project.tracks[0]!.id, asset, {
      timelineStart: 1.15,
    });
    project = added.project;
    const history = new TimelineHistoryManager(project);

    // Current first beat is at 1.15 + 0.20 = 1.35s -> nearest 0.5s beat is 1.50s -> clip.start = 1.30s
    const aligned = alignClipToBeatInProject(project, added.clip.id, asset);
    expect(aligned.clips[added.clip.id]!.start).toBeCloseTo(1.3, 3);

    history.commit(aligned, 'Align to beat');
    const undone = history.undo();
    expect(undone?.clips[added.clip.id]!.start).toBeCloseTo(1.15, 3);
    const redone = history.redo();
    expect(redone?.clips[added.clip.id]!.start).toBeCloseTo(1.3, 3);
  });

  it('supports beat-based crossfade presets (2, 4, 8 beats) and prevents zero-length trims', () => {
    const presets100 = getBeatCrossfadePresets(100);
    expect(presets100.map((p) => p.beats)).toEqual([2, 4, 8]);
    expect(presets100[0]!.durationSec).toBeCloseTo(1.2, 3);
    expect(presets100[1]!.durationSec).toBeCloseTo(2.4, 3);
    expect(presets100[2]!.durationSec).toBeCloseTo(4.8, 3);

    let project = createProjectRecord({ name: 'Beat Crossfade' });
    const trackId = project.tracks[0]!.id;
    const a1 = makeAsset({ id: 'a1', durationSec: 10, detectedBpm: 100 });
    const a2 = makeAsset({ id: 'a2', durationSec: 10, detectedBpm: 100 });
    const r1 = addClipFromAsset(project, trackId, a1, { timelineStart: 0 });
    const r2 = addClipFromAsset(r1.project, trackId, a2, { timelineStart: 10 });
    project = r2.project;

    const xfade = applyCrossfadeBetweenClips(project, r1.clip.id, r2.clip.id, {
      durationSec: presets100[1]!.durationSec, // 4 beats = 2.4s
      curve: 'equalPower',
      alignOverlap: true,
    });
    expect(xfade).not.toBeNull();
    expect(xfade!.crossfadeDurationSec).toBeCloseTo(2.4, 3);
    expect(xfade!.project.clips[r2.clip.id]!.start).toBeCloseTo(7.6, 3);

    // Extreme trim never creates zero-length clip
    const trimmedLeft = trimClipLeftInProject(xfade!.project, r1.clip.id, 999);
    expect(trimmedLeft.clips[r1.clip.id]!.duration).toBeGreaterThanOrEqual(0.1);
    const trimmedRight = trimClipRightInProject(xfade!.project, r1.clip.id, 0, 10);
    expect(trimmedRight.clips[r1.clip.id]!.duration).toBeGreaterThanOrEqual(0.1);
  });

  it('assesses BPM compatibility and preserves all M8 settings across mode switch and IndexedDB reload', async () => {
    expect(assessBpmCompatibility(100, 100).status).toBe('exact');
    expect(assessBpmCompatibility(108, 100).status).toBe('good');
    const large = assessBpmCompatibility(150, 100);
    expect(large.status).toBe('large-diff');
    expect(large.withinSafeRange).toBe(false);
    expect(large.clampedRatio).toBe(0.75);

    let project = createProjectRecord({ name: 'Mode & DB Persistence', editorMode: 'simple' });
    const songA = makeAsset({ id: 'a', durationSec: 6, detectedBpm: 100 });
    const songB = makeAsset({ id: 'b', durationSec: 6, detectedBpm: 120 });
    const rA = addClipFromAsset(project, project.tracks[0]!.id, songA, { timelineStart: 0 });
    const rB = addClipFromAsset(rA.project, rA.project.tracks[0]!.id, songB, {
      timelineStart: 6,
    });
    project = rB.project;

    // Match Song B (120 BPM) to Project BPM (100 BPM) => ratio 0.8333, duration 6 / 0.8333 = 7.2s
    project = updateClipTempoInProject(
      project,
      rB.clip.id,
      { syncToProjectBpm: true, preservePitch: true },
      songB,
    );
    expect(project.clips[rB.clip.id]!.tempoRatio).toBeCloseTo(100 / 120, 3);
    expect(project.clips[rB.clip.id]!.duration).toBeCloseTo(7.2, 1);

    // Update beat grid & verify areProjectsEquivalent detects beatGrid-only changes for autosave
    const assetsMap = new Map([
      [songA.id, songA],
      [songB.id, songB],
    ]);
    const beforeGridChange = project;
    project = updateProjectBeatGridInProject(
      project,
      { beatsPerBar: 3, snapEnabled: true, snapDivision: 'half-beat' },
      assetsMap,
    );
    expect(areProjectsEquivalent(beforeGridChange, project)).toBe(false);
    project = switchProjectEditorMode(project, 'studio');

    // Persist in IndexedDB and reload
    await db.projects.put(project);
    const loaded = await projectRepo.getProject(project.id);
    expect(loaded).toBeDefined();
    expect(loaded!.editorMode).toBe('studio');
    expect(loaded!.beatGrid).toEqual({
      bpm: 100,
      beatsPerBar: 3,
      showGrid: true,
      snapEnabled: true,
      snapDivision: 'half-beat',
    });
    expect(loaded!.clips[rB.clip.id]!.syncToProjectBpm).toBe(true);
    expect(loaded!.clips[rB.clip.id]!.preservePitch).toBe(true);
    expect(loaded!.clips[rB.clip.id]!.tempoRatio).toBeCloseTo(0.8333, 3);
  });
});
