import type { ProjectAccent } from '@/types/project';

/** Tailwind class sets for each project accent, kept in one place for consistency. */
export const accentStyles: Record<
  ProjectAccent,
  { gradient: string; text: string; ring: string; soft: string; fill: string }
> = {
  violet: {
    gradient: 'from-violet-500/30 via-violet-500/10 to-transparent',
    text: 'text-violet-300',
    ring: 'ring-violet-400/40',
    soft: 'bg-violet-500/15',
    fill: '#a78bfa',
  },
  purple: {
    gradient: 'from-fuchsia-500/30 via-purple-500/10 to-transparent',
    text: 'text-fuchsia-300',
    ring: 'ring-fuchsia-400/40',
    soft: 'bg-fuchsia-500/15',
    fill: '#e879f9',
  },
  indigo: {
    gradient: 'from-indigo-500/30 via-indigo-500/10 to-transparent',
    text: 'text-indigo-300',
    ring: 'ring-indigo-400/40',
    soft: 'bg-indigo-500/15',
    fill: '#818cf8',
  },
  blue: {
    gradient: 'from-blue-500/30 via-blue-500/10 to-transparent',
    text: 'text-blue-300',
    ring: 'ring-blue-400/40',
    soft: 'bg-blue-500/15',
    fill: '#60a5fa',
  },
  cyan: {
    gradient: 'from-cyan-400/30 via-cyan-400/10 to-transparent',
    text: 'text-cyan-300',
    ring: 'ring-cyan-400/40',
    soft: 'bg-cyan-400/15',
    fill: '#22d3ee',
  },
};

export const ACCENT_ORDER: ProjectAccent[] = ['violet', 'blue', 'cyan', 'purple', 'indigo'];
