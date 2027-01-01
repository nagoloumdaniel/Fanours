import { Minus, TrendingDown, TrendingUp } from 'lucide-react';
import type { ReactNode } from 'react';
import { surfaceClass, cx, toneClass, type Tone } from './primitives.js';

export interface BadgeProps {
  readonly tone?: Tone;
  readonly children: ReactNode;
  readonly className?: string;
}

export function Badge({ tone = 'neutral', children, className }: BadgeProps) {
  return (
    <span
      className={cx(
        'inline-flex max-w-full items-center gap-1.5 rounded-sm px-2.5 py-1 text-xs font-semibold',
        toneClass[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/** Le texte porte l'état ; le point n'est qu'un repère. */
export function StatusPill({ tone, label }: { readonly tone: Tone; readonly label: string }) {
  return (
    <Badge tone={tone}>
      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current" />
      {label}
    </Badge>
  );
}

export interface SkeletonProps {
  readonly className?: string;
}

export function Skeleton({ className }: SkeletonProps) {
  return <div aria-hidden="true" className={cx('skeleton h-4 w-full rounded-sm', className)} />;
}

export interface KpiCardProps {
  readonly label: string;
  /** Valeur déjà formatée selon la locale. */
  readonly value: string;
  readonly icon: ReactNode;
  readonly trend?: { readonly direction: 'up' | 'down' | 'flat'; readonly label: string };
  readonly hint?: string;
  readonly loading?: boolean;
}

const TRENDS = {
  up: { tone: 'success', Icon: TrendingUp },
  down: { tone: 'error', Icon: TrendingDown },
  flat: { tone: 'neutral', Icon: Minus },
} as const;

export function KpiCard({ label, value, icon, trend, hint, loading = false }: KpiCardProps) {
  const shown = trend ? TRENDS[trend.direction] : null;
  return (
    <div className={cx(surfaceClass, 'flex min-w-0 flex-col gap-2 p-5')} aria-busy={loading}>
      <div className="flex items-start justify-between gap-2">
        <span
          aria-hidden="true"
          className="flex size-10 items-center justify-center rounded-md bg-accent"
        >
          {icon}
        </span>
        {!loading && trend && shown && (
          <Badge tone={shown.tone}>
            <shown.Icon aria-hidden="true" className="size-3 shrink-0" />
            {trend.label}
          </Badge>
        )}
      </div>
      <p className="m-0 mt-2 text-sm text-muted">{label}</p>
      {loading ? (
        <Skeleton className="h-8 w-32" />
      ) : (
        <p className="m-0 font-heading text-2xl font-bold tabular-nums">{value}</p>
      )}
      {hint && <p className="m-0 text-xs text-muted">{hint}</p>}
    </div>
  );
}
