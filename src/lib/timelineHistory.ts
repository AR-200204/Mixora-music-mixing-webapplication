import type { ProjectRecord } from '@/types/project';
import { areProjectsEquivalent } from '@/db/projectRepo';

export interface HistoryEntry {
  label: string;
  project: ProjectRecord;
}

export interface TimelineHistorySnapshot {
  present: ProjectRecord;
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
  undoCount: number;
  redoCount: number;
}

const DEFAULT_MAX_HISTORY = 50;

/**
 * Undo/Redo history manager for `ProjectRecord` timeline editing.
 *
 * Supports:
 * - Discrete actions (`commit(nextProject, label)`): records a single history entry
 *   if `nextProject` differs from `present`, and clears the redo stack.
 * - Continuous drag/trim gestures (`beginGesture(label)` -> `updateGesture(previewProject)` -> `commitGesture()`):
 *   coalesces all intermediate mousemove frames into a single undo entry on pointerup.
 * - `undo()` and `redo()` returning the restored `ProjectRecord`.
 */
export class TimelineHistoryManager {
  private past: HistoryEntry[] = [];
  private present: ProjectRecord;
  private future: HistoryEntry[] = [];
  private gestureBaseline: { project: ProjectRecord; label: string } | null = null;
  private readonly maxDepth: number;

  constructor(initialProject: ProjectRecord, maxDepth: number = DEFAULT_MAX_HISTORY) {
    this.present = initialProject;
    this.maxDepth = maxDepth;
  }

  getPresent(): ProjectRecord {
    return this.present;
  }

  getSnapshot(): TimelineHistorySnapshot {
    return {
      present: this.present,
      canUndo: this.past.length > 0,
      canRedo: this.future.length > 0,
      undoLabel: this.past.length > 0 ? this.past[this.past.length - 1]!.label : null,
      redoLabel: this.future.length > 0 ? this.future[this.future.length - 1]!.label : null,
      undoCount: this.past.length,
      redoCount: this.future.length,
    };
  }

  /**
   * Resets the history manager to a newly loaded project baseline.
   */
  reset(project: ProjectRecord): void {
    this.past = [];
    this.present = project;
    this.future = [];
    this.gestureBaseline = null;
  }

  /**
   * Synchronizes `present` metadata (such as `updatedAt` after autosave) without
   * creating an undo step or clearing redo history.
   */
  syncMetadata(project: ProjectRecord): void {
    this.present = project;
  }

  /**
   * Commits a completed discrete edit (e.g. Add Clip, Split Clip, Delete Clip,
   * Property Edit). Skips recording if the project did not change.
   */
  commit(nextProject: ProjectRecord, label: string): ProjectRecord {
    this.gestureBaseline = null;
    if (areProjectsEquivalent(this.present, nextProject)) {
      this.present = nextProject;
      return this.present;
    }

    this.past.push({ label, project: this.present });
    if (this.past.length > this.maxDepth) {
      this.past.shift();
    }
    this.present = nextProject;
    this.future = [];
    return this.present;
  }

  /**
   * Starts a continuous drag or trim gesture. Subsequent `updateGesture()` calls
   * update `present` for live visual & audio feedback without pushing to `past`
   * until `commitGesture()` is called on pointer release.
   */
  beginGesture(label: string): void {
    if (!this.gestureBaseline) {
      this.gestureBaseline = {
        project: this.present,
        label,
      };
    }
  }

  /**
   * Updates `present` during an active drag/trim gesture without adding a history step.
   */
  updateGesture(previewProject: ProjectRecord): ProjectRecord {
    if (!this.gestureBaseline) {
      this.beginGesture('Edit clip');
    }
    this.present = previewProject;
    return this.present;
  }

  /**
   * Finalizes an active drag/trim gesture, recording a single undo entry if the
   * final project differs from the pre-gesture baseline.
   */
  commitGesture(finalProject?: ProjectRecord): { project: ProjectRecord; committed: boolean } {
    const next = finalProject ?? this.present;
    const baseline = this.gestureBaseline;
    this.gestureBaseline = null;

    if (!baseline) {
      this.present = next;
      return { project: this.present, committed: false };
    }

    if (areProjectsEquivalent(baseline.project, next)) {
      this.present = baseline.project;
      return { project: this.present, committed: false };
    }

    this.past.push({ label: baseline.label, project: baseline.project });
    if (this.past.length > this.maxDepth) {
      this.past.shift();
    }
    this.present = next;
    this.future = [];
    return { project: this.present, committed: true };
  }

  /**
   * Cancels an in-progress gesture and restores the baseline project.
   */
  cancelGesture(): ProjectRecord {
    if (this.gestureBaseline) {
      this.present = this.gestureBaseline.project;
      this.gestureBaseline = null;
    }
    return this.present;
  }

  /**
   * Undoes the most recent timeline action, if available.
   */
  undo(): ProjectRecord | null {
    this.gestureBaseline = null;
    if (this.past.length === 0) return null;
    const entry = this.past.pop()!;
    this.future.push({ label: entry.label, project: this.present });
    this.present = entry.project;
    return this.present;
  }

  /**
   * Redoes the most recently undone timeline action, if available.
   */
  redo(): ProjectRecord | null {
    this.gestureBaseline = null;
    if (this.future.length === 0) return null;
    const entry = this.future.pop()!;
    this.past.push({ label: entry.label, project: this.present });
    this.present = entry.project;
    return this.present;
  }
}
