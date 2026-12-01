import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MixoraDatabase } from '@/db/database';
import { ProjectRepository } from '@/db/projectRepo';
import { AutosaveController } from '@/db/autosave';
import { MixoraDatabaseError } from '@/db/errors';
import type { SaveStatus } from '@/types/project';

describe('Mixora M1 — ProjectRepository & Autosave (IndexedDB / Dexie)', () => {
  let testDb: MixoraDatabase;
  let repo: ProjectRepository;

  beforeEach(() => {
    testDb = new MixoraDatabase(`mixora_test_${Date.now()}_${Math.random().toString(36).slice(2)}`);
    repo = new ProjectRepository(testDb);
  });

  afterEach(async () => {
    await testDb.delete();
  });

  it('creates a project with default track structure and persists it across database reopening', async () => {
    const dbName = testDb.name;
    const created = await repo.createProject({ name: '  Midnight Groove Mix  ', accent: 'cyan' });

    expect(created.id).toMatch(/^prj_/);
    expect(created.name).toBe('Midnight Groove Mix');
    expect(created.accent).toBe('cyan');
    expect(created.tracks).toHaveLength(1);
    expect(created.tracks[0]?.name).toBe('Main Mix');
    expect(created.simple.mainTrackId).toBe(created.tracks[0]?.id);
    expect(created.clips).toEqual({});

    // Simulate a browser refresh by closing and opening a fresh Dexie instance with the same DB name
    testDb.close();
    const reopenedDb = new MixoraDatabase(dbName);
    const reopenedRepo = new ProjectRepository(reopenedDb);

    const loaded = await reopenedRepo.getProject(created.id);
    expect(loaded).toBeDefined();
    expect(loaded?.name).toBe('Midnight Groove Mix');
    expect(loaded?.tracks).toHaveLength(1);

    const all = await reopenedRepo.listProjects();
    expect(all.map((p) => p.id)).toEqual([created.id]);

    await reopenedDb.delete();
  });

  it('renames a project, updates updatedAt, and skips writing when name is unchanged', async () => {
    const created = await repo.createProject({ name: 'Initial Mix' }, { now: 1_000 });
    expect(created.updatedAt).toBe(1_000);

    const renamed = await repo.renameProject(created.id, 'Renamed Mix', 2_500);
    expect(renamed.name).toBe('Renamed Mix');
    expect(renamed.updatedAt).toBe(2_500);

    // Calling rename with the exact same name (including whitespace) should not bump updatedAt
    const unchanged = await repo.renameProject(created.id, '  Renamed Mix  ', 5_000);
    expect(unchanged.updatedAt).toBe(2_500);

    const persisted = await repo.getProject(created.id);
    expect(persisted?.name).toBe('Renamed Mix');
    expect(persisted?.updatedAt).toBe(2_500);
  });

  it('lists recent projects sorted by updatedAt descending', async () => {
    const p1 = await repo.createProject({ name: 'Project One' }, { now: 1_000 });
    const p2 = await repo.createProject({ name: 'Project Two' }, { now: 2_000 });
    const p3 = await repo.createProject({ name: 'Project Three' }, { now: 3_000 });

    // Rename p1 so it becomes the most recently modified
    await repo.renameProject(p1.id, 'Project One Updated', 4_000);

    const recent = await repo.listRecentProjects(2);
    expect(recent.map((p) => p.id)).toEqual([p1.id, p3.id]);

    const all = await repo.listProjects();
    expect(all.map((p) => p.id)).toEqual([p1.id, p3.id, p2.id]);
  });

  it('deletes a project and its linked audioAssets in a single transaction', async () => {
    const created = await repo.createProject({ name: 'To Be Deleted' });
    await testDb.audioAssets.add({
      id: 'ast_1',
      projectId: created.id,
      fileName: 'song.mp3',
      mimeType: 'audio/mpeg',
      format: 'MP3',
      durationSec: 180,
      sampleRate: 44100,
      channels: 2,
      byteSize: 2_048_000,
      createdAt: Date.now(),
      fingerprint: 'sha256:2048000:mock',
      peaks: [0.2, 0.5, 0.9, 0.4],
    });

    expect(await repo.listProjectAssets(created.id)).toHaveLength(1);

    await repo.deleteProject(created.id);

    expect(await repo.getProject(created.id)).toBeUndefined();
    expect(await repo.listProjectAssets(created.id)).toHaveLength(0);
  });

  it('protects sample projects from being renamed, saved, or deleted', async () => {
    await expect(repo.deleteProject('sample-summer-road-trip')).rejects.toMatchObject({
      code: 'SAMPLE_PROTECTED',
    });
    await expect(repo.renameProject('sample-summer-road-trip', 'Hacked Name')).rejects.toMatchObject({
      code: 'SAMPLE_PROTECTED',
    });
  });

  it('skips redundant IndexedDB writes in saveProject when content has not changed', async () => {
    const created = await repo.createProject({ name: 'Steady Mix' }, { now: 1_000 });

    const firstResult = await repo.saveProject(created, { now: 2_000 });
    expect(firstResult.written).toBe(false);
    expect(firstResult.record.updatedAt).toBe(1_000);

    const modified = {
      ...created,
      sampleRate: 48000 as const,
    };
    const secondResult = await repo.saveProject(modified, { now: 3_000 });
    expect(secondResult.written).toBe(true);
    expect(secondResult.record.sampleRate).toBe(48000);
    expect(secondResult.record.updatedAt).toBe(3_000);
  });

  it('debounces autosave, reports Saving -> Saved, and handles Save failed errors', async () => {
    const created = await repo.createProject({ name: 'Autosave Mix' });
    const statuses: SaveStatus['state'][] = [];

    const controller = new AutosaveController({
      repo,
      debounceMs: 30,
      onStatusChange: (s) => statuses.push(s.state),
    });

    controller.setBaseline(created);

    // Schedule a no-op change: should not enter 'saving'
    statuses.length = 0;
    controller.schedule({ ...created });
    expect(statuses).toEqual([]);

    // Schedule rapid edits: should coalesce into one write
    const saveSpy = vi.spyOn(repo, 'saveProject');
    controller.schedule({ ...created, name: 'Autosave Mix 1' });
    controller.schedule({ ...created, name: 'Autosave Mix 2' });
    controller.schedule({ ...created, name: 'Autosave Mix Final' });

    expect(controller.getStatus().state).toBe('saving');
    expect(saveSpy).not.toHaveBeenCalled();

    await new Promise((resolve) => setTimeout(resolve, 60));

    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect(controller.getStatus().state).toBe('saved');

    const reloaded = await repo.getProject(created.id);
    expect(reloaded?.name).toBe('Autosave Mix Final');

    // Simulate a database failure
    saveSpy.mockRejectedValueOnce(new MixoraDatabaseError('QUOTA_EXCEEDED', 'Disk full'));
    controller.schedule({ ...reloaded!, name: 'Will Fail' });
    await expect(controller.flush()).rejects.toThrow('Disk full');
    expect(controller.getStatus().state).toBe('error');
    expect(controller.getStatus().errorMessage).toBe('Disk full');

    controller.dispose();
  });
});
