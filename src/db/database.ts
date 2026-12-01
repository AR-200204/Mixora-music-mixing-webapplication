import Dexie, { type EntityTable } from 'dexie';
import type { AudioAssetRecord, ProjectRecord } from '@/types/project';

export const MIXORA_DB_NAME = 'mixora_db';

/**
 * Centralized Dexie.js IndexedDB configuration for Mixora.
 *
 * Tables:
 * - `projects`: persistent user project records (tracks, clips, settings, timestamps).
 * - `audioAssets`: metadata, real waveform peaks, & original audio Blobs linked to a project by `projectId`.
 */
export class MixoraDatabase extends Dexie {
  projects!: EntityTable<ProjectRecord, 'id'>;
  audioAssets!: EntityTable<AudioAssetRecord, 'id'>;

  constructor(name: string = MIXORA_DB_NAME) {
    super(name);

    this.version(1).stores({
      projects: 'id, name, createdAt, updatedAt',
      audioAssets: 'id, projectId, fileName, createdAt',
    });

    this.version(2).stores({
      projects: 'id, name, createdAt, updatedAt',
      audioAssets: 'id, projectId, fileName, createdAt, [projectId+fingerprint]',
    });
  }
}

/** Singleton database instance used by the application. */
export const db = new MixoraDatabase();

/**
 * Checks whether IndexedDB is available in the current browser environment.
 */
export function isIndexedDbAvailable(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}
