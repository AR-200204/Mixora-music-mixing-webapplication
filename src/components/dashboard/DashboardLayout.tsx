import { useCallback, useMemo, useState } from 'react';
import { Outlet } from 'react-router';
import { Menu, Plus } from 'lucide-react';
import { Sidebar } from '@/components/dashboard/Sidebar';
import { NewProjectDialog } from '@/components/dashboard/NewProjectDialog';
import { ProjectDetailsDialog } from '@/components/dashboard/ProjectDetailsDialog';
import { Logo } from '@/components/common/Logo';
import { IconButton } from '@/components/common/IconButton';
import { useToast } from '@/hooks/useToast';
import type { DashboardOutletContext } from '@/hooks/useDashboard';
import type { ProjectSummary } from '@/types/project';

export function DashboardLayout() {
  const { notify } = useToast();
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const openNewProject = useCallback(() => {
    setDrawerOpen(false);
    setNewProjectOpen(true);
  }, []);

  const openProject = useCallback((project: ProjectSummary) => setSelectedProjectId(project.id), []);

  const onCreated = (project: ProjectSummary) => {
    setNewProjectOpen(false);
    notify({ tone: 'success', title: 'Project created', description: `"${project.name}" was added to your projects.` });
  };

  const outletContext = useMemo<DashboardOutletContext>(
    () => ({ openNewProject, openProject }),
    [openNewProject, openProject],
  );

  return (
    <div className="relative min-h-screen bg-ink-900">
      <div
        className="pointer-events-none fixed top-0 right-0 h-[480px] w-[720px] rounded-full bg-gradient-to-bl from-violet-700/15 via-blue-700/10 to-transparent blur-3xl"
        aria-hidden
      />

      {/* Desktop sidebar */}
      <Sidebar onNewProject={openNewProject} className="fixed inset-y-0 left-0 z-30 hidden lg:flex" />

      {/* Mobile drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 animate-fade-in bg-ink-950/70 backdrop-blur-sm" onClick={() => setDrawerOpen(false)} />
          <Sidebar
            onNewProject={openNewProject}
            onClose={() => setDrawerOpen(false)}
            className="relative animate-scale-in shadow-2xl"
          />
        </div>
      )}

      {/* Mobile top bar */}
      <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-white/5 bg-ink-900/85 px-4 backdrop-blur-xl lg:hidden">
        <IconButton label="Open navigation" icon={<Menu className="size-5" />} onClick={() => setDrawerOpen(true)} />
        <Logo to="/" />
        <IconButton label="New project" icon={<Plus className="size-5" />} onClick={openNewProject} />
      </header>

      <main className="relative lg:pl-64">
        <div className="mx-auto max-w-[1400px] px-5 py-8 sm:px-8 lg:py-10">
          <Outlet context={outletContext} />
        </div>
      </main>

      <NewProjectDialog open={newProjectOpen} onClose={() => setNewProjectOpen(false)} onCreated={onCreated} />
      <ProjectDetailsDialog
        key={selectedProjectId ?? 'none'}
        projectId={selectedProjectId}
        onClose={() => setSelectedProjectId(null)}
      />
    </div>
  );
}
