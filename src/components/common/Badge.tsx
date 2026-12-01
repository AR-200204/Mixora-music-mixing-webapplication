import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

type BadgeTone = 'neutral' | 'violet' | 'cyan' | 'amber' | 'blue';

const tones: Record<BadgeTone, string> = {
  neutral: 'bg-white/[0.06] text-fg-muted ring-white/10',
  violet: 'bg-violet-500/15 text-violet-200 ring-violet-400/25',
  blue: 'bg-blue-500/15 text-blue-200 ring-blue-400/25',
  cyan: 'bg-cyan-400/10 text-cyan-200 ring-cyan-300/25',
  amber: 'bg-amber-400/10 text-amber-200 ring-amber-300/25',
};

interface BadgeProps {
  children: ReactNode;
  tone?: BadgeTone;
  icon?: ReactNode;
  className?: string;
}

export function Badge({ children, tone = 'neutral', icon, className }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset',
        tones[tone],
        className,
      )}
    >
      {icon}
      {children}
    </span>
  );
}
