import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router';
import { cn } from '@/lib/cn';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'outline' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

const base =
  'group relative inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-xl font-medium ' +
  'transition-all duration-200 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-cyan ' +
  'disabled:pointer-events-none disabled:opacity-50 active:scale-[0.98]';

const variants: Record<ButtonVariant, string> = {
  primary:
    'bg-brand-gradient text-white shadow-[0_8px_30px_-8px_rgb(99_102_241_/_0.7)] ' +
    'hover:shadow-[0_10px_40px_-6px_rgb(99_102_241_/_0.85)] hover:brightness-110',
  secondary: 'bg-white/[0.06] text-fg ring-1 ring-white/10 ring-inset hover:bg-white/[0.1] hover:ring-white/20',
  outline: 'bg-transparent text-fg ring-1 ring-violet-400/40 ring-inset hover:bg-violet-500/10 hover:ring-violet-300/60',
  ghost: 'bg-transparent text-fg-muted hover:bg-white/[0.06] hover:text-fg',
  danger: 'bg-rose-500/15 text-rose-200 ring-1 ring-rose-400/30 ring-inset hover:bg-rose-500/25',
};

const sizes: Record<ButtonSize, string> = {
  sm: 'h-9 px-3.5 text-sm',
  md: 'h-11 px-5 text-sm',
  lg: 'h-13 px-7 text-base',
};

interface StyleProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
  fullWidth?: boolean;
}

export function buttonClasses({
  variant = 'primary',
  size = 'md',
  fullWidth,
  className,
}: Pick<StyleProps, 'variant' | 'size' | 'fullWidth'> & { className?: string }) {
  return cn(base, variants[variant], sizes[size], fullWidth && 'w-full', className);
}

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & StyleProps;

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant, size, leftIcon, rightIcon, fullWidth, className, children, type = 'button', ...rest },
  ref,
) {
  return (
    <button ref={ref} type={type} className={buttonClasses({ variant, size, fullWidth, className })} {...rest}>
      {leftIcon}
      {children}
      {rightIcon}
    </button>
  );
});

export type ButtonLinkProps = LinkProps & StyleProps;

/** A router link styled as a button. */
export function ButtonLink({ variant, size, leftIcon, rightIcon, fullWidth, className, children, ...rest }: ButtonLinkProps) {
  return (
    <Link className={buttonClasses({ variant, size, fullWidth, className })} {...rest}>
      {leftIcon}
      {children}
      {rightIcon}
    </Link>
  );
}
