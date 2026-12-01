import type { ProjectSummary } from '@/types/project';
import { ProjectCard } from './ProjectCard';

interface ProjectGridProps {
  projects: ProjectSummary[];
  onOpen: (project: ProjectSummary) => void;
}

export function ProjectGrid({ projects, onOpen }: ProjectGridProps) {
  return (
    <ul className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
      {projects.map((project) => (
        <li key={project.id} className="animate-fade-up">
          <ProjectCard project={project} onOpen={onOpen} />
        </li>
      ))}
    </ul>
  );
}
