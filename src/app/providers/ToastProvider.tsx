import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { cn } from '@/lib/cn';
import { createId } from '@/lib/id';
import { ToastContext, type Toast, type ToastContextValue } from './toastContext';

const TOAST_DURATION_MS = 3800;

const toneIcon = {
  success: <CheckCircle2 className="size-5 text-emerald-400" aria-hidden />,
  info: <Info className="size-5 text-cyan-300" aria-hidden />,
  error: <XCircle className="size-5 text-rose-400" aria-hidden />,
} as const;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const timers = useRef(new Map<string, number>());

  const dismiss = useCallback((id: string) => {
    setToasts((list) => list.filter((t) => t.id !== id));
    const timer = timers.current.get(id);
    if (timer) window.clearTimeout(timer);
    timers.current.delete(id);
  }, []);

  const notify = useCallback<ToastContextValue['notify']>(
    ({ tone = 'info', ...rest }) => {
      const id = createId('toast');
      setToasts((list) => [...list.slice(-3), { id, tone, ...rest }]);
      timers.current.set(id, window.setTimeout(() => dismiss(id), TOAST_DURATION_MS));
    },
    [dismiss],
  );

  const value = useMemo(() => ({ notify }), [notify]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      {createPortal(
        <div
          className="pointer-events-none fixed right-4 bottom-4 z-[100] flex w-full max-w-sm flex-col gap-2"
          role="region"
          aria-label="Notifications"
          aria-live="polite"
        >
          {toasts.map((t) => (
            <div
              key={t.id}
              className={cn(
                'panel pointer-events-auto flex animate-scale-in items-start gap-3 !rounded-xl p-4',
                'border-white/10 bg-ink-800/95',
              )}
              role="status"
            >
              {toneIcon[t.tone]}
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-fg">{t.title}</p>
                {t.description && <p className="mt-0.5 text-sm text-fg-muted">{t.description}</p>}
              </div>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                className="rounded-md p-1 text-fg-subtle transition hover:bg-white/5 hover:text-fg"
                aria-label="Dismiss notification"
              >
                <X className="size-4" />
              </button>
            </div>
          ))}
        </div>,
        document.body,
      )}
    </ToastContext.Provider>
  );
}
