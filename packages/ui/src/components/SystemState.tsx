import { WifiOff } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from './Button.js';
import { cx, toneClass, type Tone } from './primitives.js';

const TONES = {
  loading: 'neutral',
  empty: 'neutral',
  error: 'error',
  forbidden: 'warning',
  'session-expired': 'warning',
  offline: 'warning',
  unavailable: 'warning',
  'stock-conflict': 'warning',
  'invalid-quantity': 'error',
  'payment-pending': 'info',
  'provider-interrupted': 'error',
  'payment-refused': 'error',
} as const satisfies Record<string, Tone>;

export type SystemStateVariant = keyof typeof TONES;

export const SYSTEM_STATE_VARIANTS = Object.keys(TONES) as ReadonlyArray<SystemStateVariant>;

interface BaseProps {
  readonly variant: SystemStateVariant;
  readonly title: string;
  readonly description?: string;
  readonly icon: ReactNode;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
  /** Sortie par un lien, quand l’action n’est pas un bouton. */
  readonly action?: ReactNode;
  /** `h1` quand l’état occupe la page entière. */
  readonly headingLevel?: 'h1' | 'h2';
}

/** Une référence s'affiche toujours avec son libellé traduit. */
export type SystemStateProps = BaseProps &
  (
    | { readonly reference?: undefined; readonly referenceLabel?: undefined }
    | { readonly reference: string; readonly referenceLabel: string }
  );

export function SystemState({
  variant,
  title,
  description,
  icon,
  actionLabel,
  onAction,
  reference,
  referenceLabel,
  action,
  headingLevel: Heading = 'h2',
}: SystemStateProps) {
  const tone = TONES[variant];
  return (
    <section
      data-state={variant}
      role={tone === 'error' ? 'alert' : 'status'}
      aria-busy={variant === 'loading' || undefined}
      className="flex flex-col items-center gap-3 rounded-lg border border-line bg-surface px-6 py-10 text-center"
    >
      <span
        aria-hidden="true"
        className={cx('flex size-12 items-center justify-center rounded-md', toneClass[tone])}
      >
        {icon}
      </span>
      <Heading className="m-0 text-lg">{title}</Heading>
      {description && <p className="m-0 max-w-[52ch] text-sm text-muted">{description}</p>}
      {actionLabel && onAction && (
        <Button variant="secondary" onClick={onAction} className="mt-2">
          {actionLabel}
        </Button>
      )}
      {action && <div className="mt-2">{action}</div>}
      {reference && (
        <p className="m-0 text-xs text-muted">
          {referenceLabel} : <span className="font-semibold">{reference}</span>
        </p>
      )}
    </section>
  );
}

export interface LoadErrorProps {
  readonly title: string;
  readonly description?: string;
  readonly retryLabel: string;
  readonly onRetry: () => void;
}

export function LoadError({ title, description, retryLabel, onRetry }: LoadErrorProps) {
  return (
    <SystemState
      variant="error"
      title={title}
      icon={<WifiOff className="size-6" />}
      actionLabel={retryLabel}
      onAction={onRetry}
      {...(description ? { description } : {})}
    />
  );
}
