import { Clock, Layers, Timer } from 'lucide-react';
import type { ProjectSummary } from '@/types/project';
import { Waveform } from '@/components/common/Waveform';
import { Badge } from '@/components/common/Badge';
import { accentStyles } from '@/lib/accents';
import { formatDuration, formatRelativeDate, pluralize } from '@/lib/format';
import { cn } from '@/lib/cn';

interface ProjectCardProps {
  project: ProjectSummary;
  onOpen: (project: ProjectSummary) => void;
}

export function ProjectCard({ project, onOpen }: ProjectCardProps) {
  const accent = accentStyles[project.accent];
  const isEmpty = project.durationSec === 0;

  return (
    <button
      type="button"
      onClick={() => onOpen(project)}
      className={cn(
        'group panel relative flex w-full flex-col overflow-hidden text-left transition duration-300',
        'hover:-translate-y-1 hover:border-white/15 hover:shadow-glow focus-visible:-translate-y-1',
      )}
      aria-label={`${project.name}${project.isSample ? ' (sample project)' : ''}. Open details.`}
    >
      {/* Thumbnail */}
      <div className={cn('relative h-32 overflow-hidden bg-gradient-to-br', accent.gradient)}>
        <div className="absolute inset-0 bg-ink-900/40" />
        <div className="absolute inset-x-4 top-1/2 h-16 -translate-y-1/2 opacity-80 transition duration-500 group-hover:opacity-100">
          {isEmpty ? (
            <div className="flex h-full items-center">
              <div className="h-px w-full border-t border-dashed border-white/20" />
            </div>
          ) : (
            <Waveform seed={project.waveSeed} bars={72} from={accent.fill} to="#22d3ee" />
          )}
        </div>
        <div className="absolute top-3 left-3 flex gap-2">
          {project.isSample ? (
            <Badge tone="amber" className="backdrop-blur">
              Sample
            </Badge>
          ) : isEmpty ? (
            <Badge tone="neutral" className="backdrop-blur">
              Empty
            </Badge>
          ) : null}
        </div>
        <span className="absolute right-3 bottom-3 rounded-md bg-ink-900/80 px-2 py-0.5 font-mono text-xs text-fg ring-1 ring-white/10">
          {formatDuration(project.durationSec)}
        </span>
      </div>

      {/* Meta */}
      <div className="flex flex-1 flex-col p-4">
        <h3 className="truncate font-semibold text-fg transition group-hover:text-white">{project.name}</h3>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-fg-subtle">
          <span className="inline-flex items-center gap-1.5" title="Last modified">
            <Clock className="size-3.5" aria-hidden />
            {formatRelativeDate(project.updatedAt)}
          </span>
          <span className="inline-flex items-center gap-1.5" title="Duration">
            <Timer className="size-3.5" aria-hidden />
            {formatDuration(project.durationSec)}
          </span>
          <span className="inline-flex items-center gap-1.5" title="Tracks">
            <Layers className="size-3.5" aria-hidden />
            {pluralize(project.trackCount, 'track')}
          </span>
        </div>
      </div>
    </button>
  );
}
