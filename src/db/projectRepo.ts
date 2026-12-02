import { db, isIndexedDbAvailable, type MixoraDatabase } from '@/db/database';
import { MixoraDatabaseError, toDatabaseError } from '@/db/errors';
import { createProjectRecord, normalizeProjectRecord } from '@/lib/projectFactory';
import { validateProjectName } from '@/lib/projectName';
import type { AudioAssetRecord, NewProjectInput, ProjectRecord } from '@/types/project';

const SAMPLE_ID_PREFIX = 'sample-';

/** Returns true if an ID belongs to a built-in read-only sample project. */
export function isSampleProjectId(id: string): boolean {
  return id.startsWith(SAMPLE_ID_PREFIX);
}

function assertStorageReady(): void {
  if (!isIndexedDbAvailable()) {
    throw new MixoraDatabaseError(
      'STORAGE_UNAVAILABLE',
      'Local browser storage (IndexedDB) is not available in this browser.',
    );
  }
}

function assertNotSample(id: string, operation: string): void {
  if (isSampleProjectId(id)) {
    throw new MixoraDatabaseError(
      'SAMPLE_PROTECTED',
      `Sample projects are read-only previews and cannot be ${operation}.`,
    );
  }
}

/**
 * Repository encapsulating all persistent CRUD operations for projects and
 * their associated audio assets in IndexedDB.
 */
export class ProjectRepository {
  private readonly database: MixoraDatabase;

  constructor(database: MixoraDatabase = db) {
    this.database = database;
  }

  /**
   * Lists all user-created projects sorted by most recently updated first.
   */
  async listProjects(): Promise<ProjectRecord[]> {
    assertStorageReady();
    try {
      const records = await this.database.projects.orderBy('updatedAt').reverse().toArray();
      return records.map(normalizeProjectRecord);
    } catch (err) {
      throw toDatabaseError(err, 'Failed to load projects from local storage.');
    }
  }

  /**
   * Lists the N most recently updated user projects.
   */
  async listRecentProjects(limit = 6): Promise<ProjectRecord[]> {
    assertStorageReady();
    try {
      const records = await this.database.projects.orderBy('updatedAt').reverse().limit(limit).toArray();
      return records.map(normalizeProjectRecord);
    } catch (err) {
      throw toDatabaseError(err, 'Failed to load recent projects from local storage.');
    }
  }

  /**
   * Retrieves a single project by ID, or `undefined` if not found.
   */
  async getProject(id: string): Promise<ProjectRecord | undefined> {
    assertStorageReady();
    try {
      const record = await this.database.projects.get(id);
      return record ? normalizeProjectRecord(record) : undefined;
    } catch (err) {
      throw toDatabaseError(err, 'Failed to read project from local storage.');
    }
  }

  /**
   * Creates and persists a new project in IndexedDB.
   */
  async createProject(
    input: NewProjectInput,
    options?: { id?: string; now?: number; waveSeed?: number },
  ): Promise<ProjectRecord> {
    assertStorageReady();
    const validationError = validateProjectName(input.name);
    if (validationError) {
      throw new MixoraDatabaseError('VALIDATION_ERROR', validationError);
    }
    const record = createProjectRecord(input, options);
    assertNotSample(record.id, 'created');

    try {
      await this.database.projects.add(record);
      return record;
    } catch (err) {
      throw toDatabaseError(err, 'Failed to save new project to local storage.');
    }
  }

  /**
   * Renames an existing user project and updates its `updatedAt` timestamp.
   * Avoids writing to IndexedDB if the trimmed name hasn't changed.
   */
  async renameProject(id: string, newName: string, now: number = Date.now()): Promise<ProjectRecord> {
    assertStorageReady();
    assertNotSample(id, 'renamed');

    const validationError = validateProjectName(newName);
    if (validationError) {
      throw new MixoraDatabaseError('VALIDATION_ERROR', validationError);
    }

    const trimmed = newName.trim();
    try {
      return await this.database.transaction('rw', this.database.projects, async () => {
        const existing = await this.database.projects.get(id);
        if (!existing) {
          throw new MixoraDatabaseError('NOT_FOUND', 'Project could not be found in local storage.');
        }
        const normalized = normalizeProjectRecord(existing);
        if (normalized.name === trimmed) {
          return normalized;
        }
        const updated: ProjectRecord = {
          ...normalized,
          name: trimmed,
          updatedAt: Math.max(now, normalized.updatedAt + 1),
        };
        await this.database.projects.put(updated);
        return updated;
      });
    } catch (err) {
      throw toDatabaseError(err, 'Failed to rename project in local storage.');
    }
  }

  /**
   * Saves changes to an existing project record and bumps `updatedAt`.
   * Skips writing if no meaningful fields changed.
   */
  async saveProject(
    project: ProjectRecord,
    options?: { now?: number; force?: boolean },
  ): Promise<{ record: ProjectRecord; written: boolean }> {
    assertStorageReady();
    assertNotSample(project.id, 'modified');

    const validationError = validateProjectName(project.name);
    if (validationError) {
      throw new MixoraDatabaseError('VALIDATION_ERROR', validationError);
    }

    try {
      return await this.database.transaction('rw', this.database.projects, async () => {
        const existing = await this.database.projects.get(project.id);
        const normalizedIncoming = normalizeProjectRecord({
          ...project,
          name: project.name.trim(),
        });

        if (existing && !options?.force && areProjectsEquivalent(existing, normalizedIncoming)) {
          return { record: normalizeProjectRecord(existing), written: false };
        }

        const now = options?.now ?? Date.now();
        const prevUpdated = existing?.updatedAt ?? normalizedIncoming.updatedAt;
        const recordToWrite: ProjectRecord = {
          ...normalizedIncoming,
          createdAt: existing?.createdAt ?? normalizedIncoming.createdAt,
          updatedAt: Math.max(now, prevUpdated + 1),
        };

        await this.database.projects.put(recordToWrite);
        return { record: recordToWrite, written: true };
      });
    } catch (err) {
      throw toDatabaseError(err, 'Failed to save project changes.');
    }
  }

  /**
   * Deletes a user project and all of its associated audio assets in a single transaction.
   * Refuses to delete sample projects.
   */
  async deleteProject(id: string): Promise<void> {
    assertStorageReady();
    assertNotSample(id, 'deleted');

    try {
      await this.database.transaction('rw', this.database.projects, this.database.audioAssets, async () => {
        const existing = await this.database.projects.get(id);
        if (!existing) {
          throw new MixoraDatabaseError('NOT_FOUND', 'Project not found in local storage.');
        }
        await this.database.audioAssets.where('projectId').equals(id).delete();
        await this.database.projects.delete(id);
      });
    } catch (err) {
      throw toDatabaseError(err, 'Failed to delete project from local storage.');
    }
  }

  /**
   * Lists audio asset metadata registered for a given project.
   */
  async listProjectAssets(projectId: string): Promise<AudioAssetRecord[]> {
    assertStorageReady();
    try {
      return await this.database.audioAssets.where('projectId').equals(projectId).sortBy('createdAt');
    } catch (err) {
      throw toDatabaseError(err, 'Failed to load project audio assets.');
    }
  }
}

/**
 * Compares two `ProjectRecord` objects ignoring `updatedAt` so we can skip
 * redundant IndexedDB writes during autosave.
 */
export function areProjectsEquivalent(a: ProjectRecord, b: ProjectRecord): boolean {
  const strip = (p: ProjectRecord) => {
    const normalized = normalizeProjectRecord(p);
    return {
      id: normalized.id,
      name: normalized.name.trim(),
      schemaVersion: normalized.schemaVersion,
      sampleRate: normalized.sampleRate,
      accent: normalized.accent,
      waveSeed: normalized.waveSeed,
      editorMode: normalized.editorMode,
      tracks: normalized.tracks,
      clips: normalized.clips,
      master: normalized.master,
      simple: normalized.simple,
      beatGrid: normalized.beatGrid,
    };
  };
  return JSON.stringify(strip(a)) === JSON.stringify(strip(b));
}

export const projectRepo = new ProjectRepository();
