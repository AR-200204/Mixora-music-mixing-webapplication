import { useMemo } from 'react';
import { Link } from 'react-router';
import { ArrowRight, FolderPlus } from 'lucide-react';
import { WelcomeBanner } from '@/components/dashboard/WelcomeBanner';
import { DashboardSection } from '@/components/dashboard/DashboardSection';
import { ProjectGrid } from '@/components/dashboard/ProjectGrid';
import { SampleNotice } from '@/components/dashboard/SampleNotice';
import { StorageAlertBanner } from '@/components/dashboard/StorageAlertBanner';
import { EmptyState } from '@/components/common/EmptyState';
import { Button } from '@/components/common/Button';
import { Switch } from '@/components/common/Switch';
import { SaveStatusIndicator } from '@/components/common/SaveStatusIndicator';
import { useProjects } from '@/hooks/useProjects';
import { useDashboard } from '@/hooks/useDashboard';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';

const RECENT_LIMIT = 6;

export function DashboardHomePage() {
  useDocumentTitle('Dashboard');
  const {
    userProjects,
    sampleProjects,
    showSamples,
    setShowSamples,
    isLoading,
    isStorageAvailable,
    storageError,
    saveStatus,
    reloadProjects,
    clearStorageError,
  } = useProjects();
  const { openNewProject, openProject } = useDashboard();

  const recent = useMemo(
    () => [...userProjects].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, RECENT_LIMIT),
    [userProjects],
  );

  return (
    <>
      {storageError && (
        <StorageAlertBanner
          message={storageError}
          isStorageAvailable={isStorageAvailable}
          onRetry={() => void reloadProjects()}
          onDismiss={clearStorageError}
        />
      )}

      <WelcomeBanner hasProjects={userProjects.length > 0} onNewProject={openNewProject} />

      <DashboardSection
        id="recent"
        title="Recent Projects"
        description={
          userProjects.length > 0
            ? 'Pick up where you left off. Saved automatically in your browser.'
            : undefined
        }
        actions={
          <div className="flex items-center gap-3">
            <SaveStatusIndicator status={saveStatus} />
            {userProjects.length > RECENT_LIMIT && (
              <Link
                to="/dashboard/projects"
                className="inline-flex items-center gap-1.5 text-sm font-medium text-violet-300 hover:text-violet-200"
              >
                View all <ArrowRight className="size-4" />
              </Link>
            )}
          </div>
        }
      >
        {isLoading ? (
          <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="panel h-52 animate-pulse bg-ink-850/60"
                aria-hidden
              />
            ))}
          </div>
        ) : recent.length > 0 ? (
          <ProjectGrid projects={recent} onOpen={openProject} />
        ) : (
          <EmptyState
            icon={<FolderPlus className="size-6" />}
            title="No projects yet"
            description="You haven't created any projects. Start a new project to begin building your first mix."
            action={
              <Button
                leftIcon={<FolderPlus className="size-4" />}
                onClick={openNewProject}
                disabled={!isStorageAvailable}
              >
                Create your first project
              </Button>
            }
          />
        )}
      </DashboardSection>

      <DashboardSection
        id="samples"
        title="Sample Projects"
        description="Examples to explore what's possible."
        actions={<Switch checked={showSamples} onChange={setShowSamples} label="Show samples" />}
      >
        {showSamples ? (
          <>
            <SampleNotice />
            <ProjectGrid projects={sampleProjects} onOpen={openProject} />
          </>
        ) : (
          <p className="rounded-xl border border-white/5 bg-ink-850/50 px-4 py-6 text-center text-sm text-fg-subtle">
            Sample projects are hidden.
          </p>
        )}
      </DashboardSection>
    </>
  );
}
