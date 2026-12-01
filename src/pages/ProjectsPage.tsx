import { useMemo, useState } from 'react';
import { FolderPlus, Plus, Search, SearchX } from 'lucide-react';
import { PageHeader } from '@/components/dashboard/PageHeader';
import { ProjectGrid } from '@/components/dashboard/ProjectGrid';
import { SampleNotice } from '@/components/dashboard/SampleNotice';
import { StorageAlertBanner } from '@/components/dashboard/StorageAlertBanner';
import { EmptyState } from '@/components/common/EmptyState';
import { Button } from '@/components/common/Button';
import { SaveStatusIndicator } from '@/components/common/SaveStatusIndicator';
import { useProjects } from '@/hooks/useProjects';
import { useDashboard } from '@/hooks/useDashboard';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { cn } from '@/lib/cn';
import type { ProjectSummary } from '@/types/project';

type Filter = 'mine' | 'samples';
type Sort = 'recent' | 'name' | 'duration';

const sorters: Record<Sort, (a: ProjectSummary, b: ProjectSummary) => number> = {
  recent: (a, b) => b.updatedAt - a.updatedAt,
  name: (a, b) => a.name.localeCompare(b.name),
  duration: (a, b) => b.durationSec - a.durationSec,
};

export function ProjectsPage() {
  useDocumentTitle('My Projects');
  const {
    userProjects,
    sampleProjects,
    isLoading,
    isStorageAvailable,
    storageError,
    saveStatus,
    reloadProjects,
    clearStorageError,
  } = useProjects();
  const { openNewProject, openProject } = useDashboard();
  const [filter, setFilter] = useState<Filter>('mine');
  const [sort, setSort] = useState<Sort>('recent');
  const [query, setQuery] = useState('');

  const source = filter === 'mine' ? userProjects : sampleProjects;
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return source.filter((p) => p.name.toLowerCase().includes(q)).sort(sorters[sort]);
  }, [source, query, sort]);

  const tabs: { id: Filter; label: string; count: number }[] = [
    { id: 'mine', label: 'My Projects', count: userProjects.length },
    { id: 'samples', label: 'Samples', count: sampleProjects.length },
  ];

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

      <PageHeader
        title="My Projects"
        description="All your mixes in one place, stored locally in your browser."
        actions={
          <>
            <SaveStatusIndicator status={saveStatus} />
            <Button
              leftIcon={<Plus className="size-4" />}
              onClick={openNewProject}
              disabled={!isStorageAvailable}
            >
              New Project
            </Button>
          </>
        }
      />

      <div className="mt-8 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div role="tablist" aria-label="Project filter" className="inline-flex rounded-xl bg-ink-850 p-1 ring-1 ring-white/5">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              role="tab"
              type="button"
              aria-selected={filter === tab.id}
              onClick={() => setFilter(tab.id)}
              className={cn(
                'inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition',
                filter === tab.id ? 'bg-white/[0.08] text-fg shadow' : 'text-fg-muted hover:text-fg',
              )}
            >
              {tab.label}
              <span className="rounded-md bg-white/[0.06] px-1.5 text-xs text-fg-subtle">{tab.count}</span>
            </button>
          ))}
        </div>

        <div className="flex flex-col gap-3 sm:flex-row">
          <label className="relative block sm:w-72">
            <span className="sr-only">Search projects</span>
            <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-fg-subtle" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search projects…"
              className="h-10 w-full rounded-xl border border-white/10 bg-ink-850 pr-3 pl-10 text-sm text-fg outline-none placeholder:text-fg-subtle focus:border-violet-400/60 focus:ring-4 focus:ring-violet-500/15"
            />
          </label>
          <label className="flex items-center gap-2 text-sm text-fg-muted">
            <span className="whitespace-nowrap">Sort by</span>
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as Sort)}
              className="h-10 rounded-xl border border-white/10 bg-ink-850 px-3 text-sm text-fg outline-none focus:border-violet-400/60"
            >
              <option value="recent">Last modified</option>
              <option value="name">Name</option>
              <option value="duration">Duration</option>
            </select>
          </label>
        </div>
      </div>

      <div className="mt-8" role="tabpanel">
        {filter === 'samples' && <SampleNotice />}

        {isLoading && filter === 'mine' ? (
          <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="panel h-52 animate-pulse bg-ink-850/60"
                aria-hidden
              />
            ))}
          </div>
        ) : visible.length > 0 ? (
          <ProjectGrid projects={visible} onOpen={openProject} />
        ) : source.length === 0 ? (
          <EmptyState
            icon={<FolderPlus className="size-6" />}
            title="No projects yet"
            description="Projects you create will appear here. Start a new project to begin your first mix."
            action={
              <Button
                leftIcon={<Plus className="size-4" />}
                onClick={openNewProject}
                disabled={!isStorageAvailable}
              >
                New Project
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<SearchX className="size-6" />}
            title="No matching projects"
            description={`Nothing matches "${query}". Try a different search.`}
            action={
              <Button variant="secondary" onClick={() => setQuery('')}>
                Clear search
              </Button>
            }
          />
        )}
      </div>
    </>
  );
}
