import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

interface EmptyStateProps {
  icon: ReactNode;
  title: string;
  description: ReactNode;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({ icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        'relative flex flex-col items-center justify-center overflow-hidden rounded-2xl border border-dashed border-white/10',
        'bg-ink-850/50 px-6 py-14 text-center',
        className,
      )}
    >
      <div className="pointer-events-none absolute -top-24 left-1/2 size-64 -translate-x-1/2 rounded-full bg-violet-600/10 blur-3xl" />
      <div className="relative mb-5 flex size-14 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-500/20 to-cyan-400/10 text-violet-200 ring-1 ring-white/10">
        {icon}
      </div>
      <h3 className="relative font-display text-lg font-semibold text-fg">{title}</h3>
      <p className="relative mt-2 max-w-md text-sm leading-relaxed text-fg-muted">{description}</p>
      {action && <div className="relative mt-6">{action}</div>}
    </div>
  );
}
