import { LoaderCircle } from 'lucide-react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cx } from './primitives.js';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'link';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  readonly loading?: boolean;
  readonly fullWidth?: boolean;
  readonly iconStart?: ReactNode;
  readonly iconEnd?: ReactNode;
  readonly children: ReactNode;
}

const base = cx(
  'relative inline-flex items-center justify-center gap-2 rounded-control border font-semibold',
  'transition-[background-color,border-color,box-shadow,transform,filter] duration-(--duration-fast) ease-out',
  'enabled:active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50',
);

const variants: Readonly<Record<ButtonVariant, string>> = {
  primary:
    'border-transparent bg-linear-135 from-primary to-cta-end text-on-primary enabled:hover:shadow-accent',
  secondary:
    'border-line-strong bg-surface text-ink enabled:hover:border-primary enabled:hover:bg-surface-secondary',
  ghost:
    'border-transparent bg-transparent text-ink enabled:hover:border-primary enabled:hover:bg-accent',
  danger: 'border-error bg-error text-on-error enabled:hover:brightness-110',
  link: 'border-transparent bg-transparent text-link underline underline-offset-4',
};

const sizes: Readonly<Record<ButtonSize, string>> = {
  sm: 'min-h-9 px-4 py-1.5 text-sm pointer-coarse:min-h-11',
  md: 'min-h-11 px-5 py-2 text-base',
  lg: 'min-h-12 px-7 py-2.5 text-lg',
};

/** Mêmes classes qu’un bouton, pour un lien qui mène ailleurs. */
export function buttonClass(
  variant: ButtonVariant = 'primary',
  size: ButtonSize = 'md',
  className?: string,
): string {
  return cx(
    base,
    variants[variant],
    sizes[size],
    'no-underline',
    variant === 'primary' && 'hover:shadow-accent',
    className,
  );
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  fullWidth = false,
  iconStart,
  iconEnd,
  disabled = false,
  type = 'button',
  className,
  children,
  ...rest
}: ButtonProps) {
  // Le libellé reste dans le DOM pendant le chargement : largeur et nom accessible conservés.
  const hidden = loading ? 'opacity-0' : '';
  return (
    <button
      {...rest}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cx(base, variants[variant], sizes[size], fullWidth && 'w-full', className)}
    >
      {loading && (
        <LoaderCircle
          aria-hidden="true"
          className="absolute size-5 animate-spin motion-reduce:animate-none"
        />
      )}
      {iconStart && (
        <span aria-hidden="true" className={cx('inline-flex shrink-0', hidden)}>
          {iconStart}
        </span>
      )}
      <span className={hidden}>{children}</span>
      {iconEnd && (
        <span aria-hidden="true" className={cx('inline-flex shrink-0', hidden)}>
          {iconEnd}
        </span>
      )}
    </button>
  );
}

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly label: string;
  readonly icon: ReactNode;
}

export function IconButton({ label, icon, className, type = 'button', ...rest }: IconButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      aria-label={label}
      title={label}
      className={cx(
        'inline-flex size-11 shrink-0 items-center justify-center rounded-control border border-transparent text-ink',
        'transition-[background-color,transform] duration-(--duration-fast) ease-out',
        'enabled:hover:bg-surface-secondary enabled:active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40',
        className,
      )}
    >
      <span aria-hidden="true" className="inline-flex">
        {icon}
      </span>
    </button>
  );
}

export interface ButtonGroupProps {
  readonly label: string;
  readonly children: ReactNode;
}

export function ButtonGroup({ label, children }: ButtonGroupProps) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-2">
      {children}
    </div>
  );
}
