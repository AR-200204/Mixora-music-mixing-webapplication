import { AlertTriangle, RefreshCw, X } from 'lucide-react';
import { Button } from '@/components/common/Button';
import { IconButton } from '@/components/common/IconButton';

interface StorageAlertBannerProps {
  message: string;
  isStorageAvailable: boolean;
  onRetry?: () => void;
  onDismiss?: () => void;
}

/**
 * Shown on the dashboard or project page when IndexedDB is unavailable or a
 * database operation fails, ensuring errors are clearly surfaced.
 */
export function StorageAlertBanner({
  message,
  isStorageAvailable,
  onRetry,
  onDismiss,
}: StorageAlertBannerProps) {
  return (
    <div
      role="alert"
      className="mb-6 flex flex-col gap-3 rounded-2xl border border-rose-400/30 bg-rose-500/10 p-4 text-sm text-rose-100 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 size-5 shrink-0 text-rose-300" aria-hidden />
        <div>
          <p className="font-semibold text-rose-100">
            {isStorageAvailable ? 'Local storage error' : 'Browser storage unavailable'}
          </p>
          <p className="mt-0.5 text-xs leading-relaxed text-rose-200/90">{message}</p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2 self-end sm:self-center">
        {onRetry && (
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<RefreshCw className="size-3.5" />}
            onClick={onRetry}
          >
            Retry
          </Button>
        )}
        {onDismiss && (
          <IconButton
            label="Dismiss storage alert"
            icon={<X className="size-4" />}
            size="sm"
            onClick={onDismiss}
          />
        )}
      </div>
    </div>
  );
}
