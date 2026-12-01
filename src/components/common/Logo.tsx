import { Link } from 'react-router';
import { cn } from '@/lib/cn';

interface LogoMarkProps {
  className?: string;
}

/** The Mixora mark: four rounded "level bars" in the brand gradient. */
export function LogoMark({ className }: LogoMarkProps) {
  return (
    <svg viewBox="0 0 32 32" className={cn('size-8', className)} aria-hidden>
      <defs>
        <linearGradient id="mixora-logo-gradient" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#8b5cf6" />
          <stop offset="0.55" stopColor="#3b82f6" />
          <stop offset="1" stopColor="#22d3ee" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill="#151937" />
      <rect x="0.5" y="0.5" width="31" height="31" rx="8.5" fill="none" stroke="rgb(255 255 255 / 0.08)" />
      <g fill="url(#mixora-logo-gradient)">
        <rect x="6" y="13" width="3" height="6" rx="1.5" />
        <rect x="11" y="8" width="3" height="16" rx="1.5" />
        <rect x="16" y="11" width="3" height="10" rx="1.5" />
        <rect x="21" y="6" width="3" height="20" rx="1.5" />
      </g>
    </svg>
  );
}

interface LogoProps {
  to?: string;
  className?: string;
  showWordmark?: boolean;
}

export function Logo({ to = '/', className, showWordmark = true }: LogoProps) {
  return (
    <Link
      to={to}
      className={cn('inline-flex items-center gap-2.5 rounded-lg focus-visible:outline-offset-4', className)}
      aria-label="Mixora home"
    >
      <LogoMark />
      {showWordmark && (
        <span className="font-display text-lg font-semibold tracking-tight text-fg">
          Mix<span className="text-gradient">ora</span>
        </span>
      )}
    </Link>
  );
}
