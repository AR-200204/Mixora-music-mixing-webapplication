import { ArrowRight, Blend, Layers, Plus, Sparkles } from 'lucide-react';
import { Button } from '@/components/common/Button';

interface WelcomeBannerProps {
  hasProjects: boolean;
  onNewProject: () => void;
}

const tips = [
  { icon: Sparkles, text: 'Simple Mode for quick mixes' },
  { icon: Layers, text: 'Studio Mode for multi-track editing' },
  { icon: Blend, text: 'Smooth crossfades between songs' },
];

export function WelcomeBanner({ hasProjects, onNewProject }: WelcomeBannerProps) {
  return (
    <div className="relative overflow-hidden rounded-3xl border border-white/10 bg-ink-800 p-7 sm:p-9">
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-violet-600/25 via-blue-600/10 to-cyan-500/15" />
      <div className="grid-backdrop pointer-events-none absolute inset-0 opacity-60" />
      <div className="pointer-events-none absolute -right-10 -bottom-20 hidden h-56 w-96 rotate-[-8deg] opacity-40 md:block">
        <div className="flex h-full items-center gap-1">
          {Array.from({ length: 48 }, (_, i) => (
            <span
              key={i}
              className="w-1.5 flex-1 rounded-full bg-gradient-to-t from-violet-500 to-cyan-300"
              style={{ height: `${25 + Math.abs(Math.sin(i * 0.55)) * 70}%` }}
            />
          ))}
        </div>
      </div>

      <div className="relative max-w-xl">
        <p className="text-sm font-medium text-cyan-200/90">Welcome to Mixora</p>
        <h1 className="mt-2 font-display text-2xl font-semibold tracking-tight text-fg sm:text-3xl">
          {hasProjects ? 'Ready for your next mix?' : "Let's create your first mix"}
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-fg-muted sm:text-base">
          Start a new project, add your favourite songs and blend them into something that's uniquely yours.
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <Button leftIcon={<Plus className="size-4" />} onClick={onNewProject}>
            New Project
          </Button>
          <a
            href="/#how-it-works"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-fg-muted transition hover:text-fg"
          >
            How it works <ArrowRight className="size-4" />
          </a>
        </div>
        <ul className="mt-7 flex flex-wrap gap-x-5 gap-y-2 text-xs text-fg-muted">
          {tips.map(({ icon: Icon, text }) => (
            <li key={text} className="inline-flex items-center gap-1.5">
              <Icon className="size-3.5 text-violet-300" aria-hidden /> {text}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
