import { useContext } from 'react';
import { ProjectsContext } from '@/app/providers/projectsContext';

export function useProjects() {
  const ctx = useContext(ProjectsContext);
  if (!ctx) throw new Error('useProjects must be used inside <ProjectsProvider>.');
  return ctx;
}
