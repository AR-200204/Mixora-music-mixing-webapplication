import { SlidersHorizontal, Sparkles } from 'lucide-react';
import type { EditorMode } from '@/types/project';
import { cn } from '@/lib/cn';

interface ModeSwitcherProps {
  mode: EditorMode;
  onChange: (mode: EditorMode) => void;
  className?: string;
}

/**
 * Segmented mode switcher allowing users to toggle seamlessly between
 * Simple Mode (beginner-friendly) and Studio Mode (advanced multitrack)
 * at any time without losing edits or interrupting audio playback.
 */
export function ModeSwitcher({ mode, onChange, className }: ModeSwitcherProps) {
  return (
    <div
      role="tablist"
      aria-label="Editor Mode"
      data-testid="editor-mode-switcher"
      data-active-mode={mode}
      className={cn(
        'inline-flex items-center gap-1 rounded-2xl border border-white/10 bg-ink-900/90 p-1 shadow-inner',
        className,
      )}
    >
      <button
        type="button"
        role="tab"
        aria-selected={mode === 'simple'}
        data-testid="mode-switch-simple"
        title="Simple Mode: easy song sequence, fades, crossfades & quick export"
        onClick={() => onChange('simple')}
        className={cn(
          'inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition sm:text-sm',
          mode === 'simple'
            ? 'bg-brand-gradient text-white shadow-[0_6px_22px_-6px_rgb(34_211_238_/_0.65)]'
            : 'text-fg-muted hover:bg-white/[0.05] hover:text-fg',
        )}
      >
        <Sparkles className="size-4" aria-hidden />
        <span>Simple Mode</span>
      </button>

      <button
        type="button"
        role="tab"
        aria-selected={mode === 'studio'}
        data-testid="mode-switch-studio"
        title="Studio Mode: multitrack timeline, overlapping clips, pan, EQ, reverb & delay"
        onClick={() => onChange('studio')}
        className={cn(
          'inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition sm:text-sm',
          mode === 'studio'
            ? 'bg-brand-gradient text-white shadow-[0_6px_22px_-6px_rgb(139_92_246_/_0.7)]'
            : 'text-fg-muted hover:bg-white/[0.05] hover:text-fg',
        )}
      >
        <SlidersHorizontal className="size-4" aria-hidden />
        <span>Studio Mode</span>
      </button>
    </div>
  );
}
