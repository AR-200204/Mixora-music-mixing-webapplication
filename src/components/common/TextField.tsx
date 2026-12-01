import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

interface TextFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  hint?: ReactNode;
  error?: string;
  trailing?: ReactNode;
}

export const TextField = forwardRef<HTMLInputElement, TextFieldProps>(function TextField(
  { label, hint, error, trailing, className, id, ...rest },
  ref,
) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const hintId = `${inputId}-hint`;
  return (
    <div className={className}>
      <label htmlFor={inputId} className="mb-2 block text-sm font-medium text-fg">
        {label}
      </label>
      <div className="relative">
        <input
          ref={ref}
          id={inputId}
          aria-invalid={error ? true : undefined}
          aria-describedby={hint || error ? hintId : undefined}
          className={cn(
            'h-11 w-full rounded-xl border bg-ink-900/80 px-4 text-sm text-fg placeholder:text-fg-subtle',
            'transition outline-none focus:ring-4',
            error
              ? 'border-rose-400/60 focus:border-rose-400 focus:ring-rose-500/15'
              : 'border-white/10 hover:border-white/20 focus:border-violet-400/70 focus:ring-violet-500/15',
            trailing ? 'pr-16' : undefined,
          )}
          {...rest}
        />
        {trailing && (
          <div className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-fg-subtle">
            {trailing}
          </div>
        )}
      </div>
      {(error || hint) && (
        <p id={hintId} className={cn('mt-2 text-xs', error ? 'text-rose-300' : 'text-fg-subtle')}>
          {error ?? hint}
        </p>
      )}
    </div>
  );
});
