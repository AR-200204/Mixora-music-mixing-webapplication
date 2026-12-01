import { AlertTriangle, CheckCircle2, HardDrive, Loader2 } from 'lucide-react';
import type { SaveStatus } from '@/types/project';
import { formatRelativeDate } from '@/lib/format';
import { cn } from '@/lib/cn';

interface SaveStatusIndicatorProps {
  status: SaveStatus;
  className?: string;
  showTimestamp?: boolean;
}

/**
 * Displays the current persistent save state:
 * - "Saving" (while writing to IndexedDB)
 * - "Saved" (when all changes are stored locally)
 * - "Save failed" (when a database or storage error occurred)
 */
export function SaveStatusIndicator({ status, className, showTimestamp = false }: SaveStatusIndicatorProps) {
  const { state, lastSavedAt, errorMessage } = status;

  if (state === 'saving') {
    return (
      <div
        role="status"
        aria-live="polite"
        data-testid="save-status"
        data-save-state="saving"
        className={cn(
          'inline-flex items-center gap-2 rounded-full bg-cyan-400/10 px-3 py-1 text-xs font-medium text-cyan-200 ring-1 ring-cyan-300/25 ring-inset',
          className,
        )}
      >
        <Loader2 className="size-3.5 animate-spin text-cyan-300" aria-hidden />
        <span>Saving</span>
      </div>
    );
  }

  if (state === 'error') {
    return (
      <div
        role="alert"
        data-testid="save-status"
        data-save-state="error"
        title={errorMessage ?? 'Save failed'}
        className={cn(
          'inline-flex items-center gap-2 rounded-full bg-rose-500/15 px-3 py-1 text-xs font-medium text-rose-200 ring-1 ring-rose-400/30 ring-inset',
          className,
        )}
      >
        <AlertTriangle className="size-3.5 text-rose-400" aria-hidden />
        <span>Save failed</span>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="save-status"
      data-save-state="saved"
      title={lastSavedAt ? `Last saved ${formatRelativeDate(lastSavedAt)}` : 'Saved locally in browser storage'}
      className={cn(
        'inline-flex items-center gap-2 rounded-full bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-200 ring-1 ring-emerald-400/25 ring-inset',
        className,
      )}
    >
      {state === 'saved' ? (
        <CheckCircle2 className="size-3.5 text-emerald-400" aria-hidden />
      ) : (
        <HardDrive className="size-3.5 text-emerald-400" aria-hidden />
      )}
      <span>Saved</span>
      {showTimestamp && lastSavedAt && (
        <span className="text-emerald-200/70">· {formatRelativeDate(lastSavedAt)}</span>
      )}
    </div>
  );
}
