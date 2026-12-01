import { useOutletContext } from 'react-router';
import type { ProjectSummary } from '@/types/project';

export interface DashboardOutletContext {
  openNewProject: () => void;
  openProject: (project: ProjectSummary) => void;
}

/** Access dashboard-level actions (dialogs) from nested dashboard pages. */
export function useDashboard() {
  return useOutletContext<DashboardOutletContext>();
}
