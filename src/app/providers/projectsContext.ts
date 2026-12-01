import { createContext } from 'react';
import type { NewProjectInput, ProjectRecord, ProjectSummary, SaveStatus } from '@/types/project';

export interface ProjectsContextValue {
  /** User-created projects loaded from IndexedDB. */
  userProjects: ProjectSummary[];
  /** Full project records keyed by project ID for open/edit views. */
  projectRecords: Record<string, ProjectRecord>;
  /** Read-only sample projects used for the initial dashboard preview. */
  sampleProjects: ProjectSummary[];
  /** True while the initial load from IndexedDB is in progress. */
  isLoading: boolean;
  /** True when IndexedDB is available in the browser. */
  isStorageAvailable: boolean;
  /** Latest database error message, if any. */
  storageError: string | null;
  /** Current save status across project operations (Saving / Saved / Save failed). */
  saveStatus: SaveStatus;
  showSamples: boolean;
  setShowSamples: (show: boolean) => void;
  createProject: (input: NewProjectInput) => Promise<ProjectSummary>;
  renameProject: (id: string, name: string) => Promise<ProjectSummary>;
  updateProjectRecord: (record: ProjectRecord) => Promise<ProjectRecord>;
  deleteProject: (id: string) => Promise<void>;
  reloadProjects: () => Promise<void>;
  clearStorageError: () => void;
  getProject: (id: string) => ProjectSummary | undefined;
  getProjectRecord: (id: string) => ProjectRecord | undefined;
}

export const ProjectsContext = createContext<ProjectsContextValue | null>(null);
