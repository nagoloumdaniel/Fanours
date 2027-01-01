export function cx(...classes: ReadonlyArray<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ');
}

/** Champs : bordure et halo au focus, sans contour (design.md 3.4.2). */
export const fieldClass = cx(
  'w-full min-w-0 border bg-surface text-base text-ink placeholder:text-muted',
  'transition-[border-color,box-shadow] duration-(--duration-fast)',
  'focus-visible:border-primary focus-visible:shadow-focus focus-visible:outline-none',
  'disabled:cursor-not-allowed disabled:opacity-60',
);

export const fieldBorder = (error: string | undefined): string =>
  error ? 'border-error' : 'border-line-input';

/** Arrondis concentriques : rayon d'une option = rayon du menu (16) moins son padding (8). */
export const menuClass = 'rounded-lg border border-line bg-surface-elevated p-2 shadow-lg';
export const menuItemClass = 'flex min-h-11 items-center gap-2 rounded-sm px-3 text-sm';

export const surfaceClass = 'rounded-lg border border-line bg-surface shadow-sm';
/** Carte de contenu des écrans : la surface avec son espace intérieur. */
export const cardClass = `${surfaceClass} p-4`;

export type Tone = 'neutral' | 'success' | 'warning' | 'error' | 'info' | 'accent';

export const toneClass: Readonly<Record<Tone, string>> = {
  neutral: 'bg-neutral-bg text-neutral',
  success: 'bg-success-bg text-success',
  warning: 'bg-warning-bg text-warning',
  error: 'bg-error-bg text-error',
  info: 'bg-info-bg text-info',
  accent: 'bg-accent text-ink',
};
