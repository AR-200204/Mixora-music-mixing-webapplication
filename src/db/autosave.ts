import type { ProjectRecord, SaveStatus } from '@/types/project';
import { areProjectsEquivalent, type ProjectRepository } from '@/db/projectRepo';
import { toDatabaseError } from '@/db/errors';

export interface AutosaveControllerOptions {
  repo: Pick<ProjectRepository, 'saveProject'>;
  debounceMs?: number;
  onStatusChange?: (status: SaveStatus) => void;
  onSavedRecord?: (record: ProjectRecord) => void;
}

/**
 * Debounced autosave controller for a project.
 *
 * - Coalesces rapid changes within `debounceMs`.
 * - Skips writing to IndexedDB when the project content is unchanged from the
 *   last persisted snapshot.
 * - Reports save lifecycle states: `idle` → `saving` → `saved` | `error`.
 */
export class AutosaveController {
  private readonly repo: Pick<ProjectRepository, 'saveProject'>;
  private readonly debounceMs: number;
  private readonly onStatusChange?: (status: SaveStatus) => void;
  private readonly onSavedRecord?: (record: ProjectRecord) => void;

  private lastSavedSnapshot: ProjectRecord | null = null;
  private pendingDraft: ProjectRecord | null = null;
  private timerId: ReturnType<typeof setTimeout> | null = null;
  private inFlight: Promise<ProjectRecord | null> | null = null;
  private status: SaveStatus = { state: 'idle', lastSavedAt: null };

  constructor(options: AutosaveControllerOptions) {
    this.repo = options.repo;
    this.debounceMs = options.debounceMs ?? 450;
    this.onStatusChange = options.onStatusChange;
    this.onSavedRecord = options.onSavedRecord;
  }

  getStatus(): SaveStatus {
    return this.status;
  }

  /**
   * Initializes the baseline snapshot (e.g. right after loading a project from IndexedDB)
   * without triggering a database write.
   */
  setBaseline(record: ProjectRecord): void {
    this.clearTimer();
    this.lastSavedSnapshot = record;
    this.pendingDraft = null;
    this.updateStatus({
      state: 'saved',
      lastSavedAt: record.updatedAt,
    });
  }

  /**
   * Schedules an autosave for `draft`. If `draft` is identical to the last saved
   * snapshot, no timer or database write is scheduled.
   */
  schedule(draft: ProjectRecord): void {
    if (this.lastSavedSnapshot && areProjectsEquivalent(this.lastSavedSnapshot, draft)) {
      this.clearTimer();
      this.pendingDraft = null;
      return;
    }

    this.pendingDraft = draft;
    this.updateStatus({
      state: 'saving',
      lastSavedAt: this.status.lastSavedAt,
    });

    this.clearTimer();
    this.timerId = setTimeout(() => {
      this.timerId = null;
      void this.flush();
    }, this.debounceMs);
  }

  /**
   * Immediately flushes any pending changes to IndexedDB.
   */
  async flush(): Promise<ProjectRecord | null> {
    this.clearTimer();

    if (this.inFlight) {
      await this.inFlight;
    }

    const draft = this.pendingDraft;
    if (!draft) {
      return this.lastSavedSnapshot;
    }

    if (this.lastSavedSnapshot && areProjectsEquivalent(this.lastSavedSnapshot, draft)) {
      this.pendingDraft = null;
      this.updateStatus({
        state: 'saved',
        lastSavedAt: this.lastSavedSnapshot.updatedAt,
      });
      return this.lastSavedSnapshot;
    }

    this.pendingDraft = null;
    this.updateStatus({
      state: 'saving',
      lastSavedAt: this.status.lastSavedAt,
    });

    const savePromise = (async () => {
      try {
        const { record } = await this.repo.saveProject(draft);
        this.lastSavedSnapshot = record;
        this.onSavedRecord?.(record);
        this.updateStatus({
          state: 'saved',
          lastSavedAt: record.updatedAt,
        });
        return record;
      } catch (err) {
        const dbErr = toDatabaseError(err, 'Failed to save project changes.');
        this.updateStatus({
          state: 'error',
          lastSavedAt: this.status.lastSavedAt,
          errorMessage: dbErr.message,
        });
        throw dbErr;
      } finally {
        this.inFlight = null;
      }
    })();

    this.inFlight = savePromise;
    return savePromise;
  }

  dispose(): void {
    this.clearTimer();
    this.pendingDraft = null;
  }

  private clearTimer(): void {
    if (this.timerId !== null) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
  }

  private updateStatus(next: SaveStatus): void {
    this.status = next;
    this.onStatusChange?.(next);
  }
}
