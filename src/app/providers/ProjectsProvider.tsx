import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { NewProjectInput, ProjectRecord, ProjectSummary, SaveStatus } from '@/types/project';
import { createSampleProjects } from '@/lib/sampleProjects';
import { ACCENT_ORDER } from '@/lib/accents';
import { toProjectSummary } from '@/lib/projectFactory';
import { isIndexedDbAvailable } from '@/db/database';
import { projectRepo, type ProjectRepository } from '@/db/projectRepo';
import { toDatabaseError } from '@/db/errors';
import { ProjectsContext, type ProjectsContextValue } from './projectsContext';

const SHOW_SAMPLES_STORAGE_KEY = 'mixora.showSamples';

function readShowSamplesPref(): boolean {
  try {
    const raw = window.localStorage.getItem(SHOW_SAMPLES_STORAGE_KEY);
    return raw === null ? true : raw === 'true';
  } catch {
    return true;
  }
}

interface ProjectsProviderProps {
  children: ReactNode;
  repository?: ProjectRepository;
}

/**
 * Persistent project management provider backed by IndexedDB (Dexie.js).
 * Replaces the M0 temporary in-memory state as the single source of truth.
 */
export function ProjectsProvider({ children, repository = projectRepo }: ProjectsProviderProps) {
  const [recordsById, setRecordsById] = useState<Record<string, ProjectRecord>>({});
  const [sampleProjects] = useState<ProjectSummary[]>(() => createSampleProjects());
  const [showSamples, setShowSamplesState] = useState<boolean>(() => readShowSamplesPref());
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isStorageAvailable, setIsStorageAvailable] = useState<boolean>(() => isIndexedDbAvailable());
  const [storageError, setStorageError] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>({
    state: 'idle',
    lastSavedAt: null,
  });

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const setShowSamples = useCallback((show: boolean) => {
    setShowSamplesState(show);
    try {
      window.localStorage.setItem(SHOW_SAMPLES_STORAGE_KEY, String(show));
    } catch {
      // Ignore localStorage quota/privacy errors
    }
  }, []);

  const reloadProjects = useCallback(async () => {
    if (!isIndexedDbAvailable()) {
      setIsStorageAvailable(false);
      setIsLoading(false);
      const message = 'Local browser storage (IndexedDB) is unavailable. Projects cannot be loaded or saved.';
      setStorageError(message);
      setSaveStatus({ state: 'error', lastSavedAt: null, errorMessage: message });
      return;
    }

    setIsStorageAvailable(true);
    setIsLoading(true);
    try {
      const list = await repository.listProjects();
      if (!mountedRef.current) return;
      const map: Record<string, ProjectRecord> = {};
      let latestUpdatedAt: number | null = null;
      for (const rec of list) {
        map[rec.id] = rec;
        if (latestUpdatedAt === null || rec.updatedAt > latestUpdatedAt) {
          latestUpdatedAt = rec.updatedAt;
        }
      }
      setRecordsById(map);
      setStorageError(null);
      setSaveStatus({
        state: 'saved',
        lastSavedAt: latestUpdatedAt,
      });
    } catch (err) {
      if (!mountedRef.current) return;
      const dbErr = toDatabaseError(err, 'Could not load projects from browser storage.');
      setStorageError(dbErr.message);
      setSaveStatus({
        state: 'error',
        lastSavedAt: null,
        errorMessage: dbErr.message,
      });
    } finally {
      if (mountedRef.current) {
        setIsLoading(false);
      }
    }
  }, [repository]);

  useEffect(() => {
    void reloadProjects();
  }, [reloadProjects]);

  const userProjects = useMemo<ProjectSummary[]>(() => {
    return Object.values(recordsById)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map(toProjectSummary);
  }, [recordsById]);

  const createProject = useCallback(
    async ({ name, accent }: NewProjectInput): Promise<ProjectSummary> => {
      setSaveStatus((prev) => ({ state: 'saving', lastSavedAt: prev.lastSavedAt }));
      try {
        const chosenAccent =
          accent ?? ACCENT_ORDER[Object.keys(recordsById).length % ACCENT_ORDER.length] ?? 'violet';
        const record = await repository.createProject({ name, accent: chosenAccent });
        if (mountedRef.current) {
          setRecordsById((prev) => ({ ...prev, [record.id]: record }));
          setStorageError(null);
          setSaveStatus({ state: 'saved', lastSavedAt: record.updatedAt });
        }
        return toProjectSummary(record);
      } catch (err) {
        const dbErr = toDatabaseError(err, 'Failed to create project.');
        if (mountedRef.current) {
          setStorageError(dbErr.message);
          setSaveStatus((prev) => ({
            state: 'error',
            lastSavedAt: prev.lastSavedAt,
            errorMessage: dbErr.message,
          }));
        }
        throw dbErr;
      }
    },
    [recordsById, repository],
  );

  const renameProject = useCallback(
    async (id: string, name: string): Promise<ProjectSummary> => {
      const existing = recordsById[id];
      if (existing && existing.name === name.trim()) {
        return toProjectSummary(existing);
      }

      setSaveStatus((prev) => ({ state: 'saving', lastSavedAt: prev.lastSavedAt }));
      try {
        const updated = await repository.renameProject(id, name);
        if (mountedRef.current) {
          setRecordsById((prev) => ({ ...prev, [updated.id]: updated }));
          setStorageError(null);
          setSaveStatus({ state: 'saved', lastSavedAt: updated.updatedAt });
        }
        return toProjectSummary(updated);
      } catch (err) {
        const dbErr = toDatabaseError(err, 'Failed to rename project.');
        if (mountedRef.current) {
          setStorageError(dbErr.message);
          setSaveStatus((prev) => ({
            state: 'error',
            lastSavedAt: prev.lastSavedAt,
            errorMessage: dbErr.message,
          }));
        }
        throw dbErr;
      }
    },
    [recordsById, repository],
  );

  const updateProjectRecord = useCallback(
    async (record: ProjectRecord): Promise<ProjectRecord> => {
      setSaveStatus((prev) => ({ state: 'saving', lastSavedAt: prev.lastSavedAt }));
      try {
        const { record: saved } = await repository.saveProject(record);
        if (mountedRef.current) {
          setRecordsById((prev) => ({ ...prev, [saved.id]: saved }));
          setStorageError(null);
          setSaveStatus({ state: 'saved', lastSavedAt: saved.updatedAt });
        }
        return saved;
      } catch (err) {
        const dbErr = toDatabaseError(err, 'Failed to save project.');
        if (mountedRef.current) {
          setStorageError(dbErr.message);
          setSaveStatus((prev) => ({
            state: 'error',
            lastSavedAt: prev.lastSavedAt,
            errorMessage: dbErr.message,
          }));
        }
        throw dbErr;
      }
    },
    [repository],
  );

  const deleteProject = useCallback(
    async (id: string): Promise<void> => {
      setSaveStatus((prev) => ({ state: 'saving', lastSavedAt: prev.lastSavedAt }));
      try {
        await repository.deleteProject(id);
        if (mountedRef.current) {
          setRecordsById((prev) => {
            const next = { ...prev };
            delete next[id];
            return next;
          });
          setStorageError(null);
          setSaveStatus({ state: 'saved', lastSavedAt: Date.now() });
        }
      } catch (err) {
        const dbErr = toDatabaseError(err, 'Failed to delete project.');
        if (mountedRef.current) {
          setStorageError(dbErr.message);
          setSaveStatus((prev) => ({
            state: 'error',
            lastSavedAt: prev.lastSavedAt,
            errorMessage: dbErr.message,
          }));
        }
        throw dbErr;
      }
    },
    [repository],
  );

  const clearStorageError = useCallback(() => setStorageError(null), []);

  const getProject = useCallback(
    (id: string): ProjectSummary | undefined => {
      const rec = recordsById[id];
      if (rec) return toProjectSummary(rec);
      return sampleProjects.find((p) => p.id === id);
    },
    [recordsById, sampleProjects],
  );

  const getProjectRecord = useCallback((id: string): ProjectRecord | undefined => recordsById[id], [recordsById]);

  const value = useMemo<ProjectsContextValue>(
    () => ({
      userProjects,
      projectRecords: recordsById,
      sampleProjects,
      isLoading,
      isStorageAvailable,
      storageError,
      saveStatus,
      showSamples,
      setShowSamples,
      createProject,
      renameProject,
      updateProjectRecord,
      deleteProject,
      reloadProjects,
      clearStorageError,
      getProject,
      getProjectRecord,
    }),
    [
      userProjects,
      recordsById,
      sampleProjects,
      isLoading,
      isStorageAvailable,
      storageError,
      saveStatus,
      showSamples,
      setShowSamples,
      createProject,
      renameProject,
      updateProjectRecord,
      deleteProject,
      reloadProjects,
      clearStorageError,
      getProject,
      getProjectRecord,
    ],
  );

  return <ProjectsContext.Provider value={value}>{children}</ProjectsContext.Provider>;
}
