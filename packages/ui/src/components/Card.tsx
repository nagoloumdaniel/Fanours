'use client';

import { ArrowRight, Layers, Package } from 'lucide-react';
import { useState, type ElementType, type ReactNode } from 'react';
import { Button } from './Button.js';
import { surfaceClass, cx, type Tone } from './primitives.js';
import { StatusPill } from './Status.js';

interface LinkedCardProps {
  readonly href: string;
  readonly name: string;
  readonly imageUrl?: string;
  /** Composant de lien du framework (ex. `next/link`). */
  readonly linkAs?: ElementType;
}

/** Toute la carte est cliquable : le lien du titre s'étire, les boutons restent au-dessus. */
const shellClass = cx(
  surfaceClass,
  'group relative flex min-w-0 flex-col overflow-hidden',
  'transition-[box-shadow,border-color] duration-(--duration-normal)',
  'hover:border-line-strong hover:shadow-md',
  'focus-within:border-primary',
);

const linkClass = 'text-ink no-underline after:absolute after:inset-0';

function CardImage({
  url,
  fallback,
  ratio,
  children,
}: {
  readonly url: string | undefined;
  readonly fallback: ElementType;
  readonly ratio: string;
  readonly children?: ReactNode;
}) {
  const [failedUrl, setFailedUrl] = useState<string>();
  const Fallback = fallback;
  return (
    <div className={cx('relative shrink-0 overflow-hidden bg-surface-secondary', ratio)}>
      {url && url !== failedUrl ? (
        // Image décorative : le titre de la carte la nomme déjà.
        <img
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailedUrl(url)}
          className="size-full object-cover"
        />
      ) : (
        <span className="flex size-full items-center justify-center text-muted">
          <Fallback aria-hidden="true" className="size-8" />
        </span>
      )}
      {children}
    </div>
  );
}

export interface ProductCardProps extends LinkedCardProps {
  readonly priceLabel: string;
  readonly priceUnit?: string;
  readonly secondaryPriceLabel?: string;
  readonly stock: { readonly tone: Tone; readonly label: string };
  /** MOQ, délai de préparation, palier. */
  readonly details?: ReadonlyArray<{ readonly label: string; readonly value: string }>;
  readonly badge?: ReactNode;
  readonly unavailable?: boolean;
  readonly action?: { readonly label: string; readonly onAction: () => void };
}

export function ProductCard({
  href,
  name,
  imageUrl,
  linkAs,
  priceLabel,
  priceUnit,
  secondaryPriceLabel,
  stock,
  details,
  badge,
  unavailable = false,
  action,
}: ProductCardProps) {
  const Link = linkAs ?? 'a';
  return (
    <article className={shellClass}>
      <CardImage url={imageUrl} fallback={Package} ratio="aspect-square">
        {badge && <span className="absolute top-2 left-2">{badge}</span>}
      </CardImage>
      <div className="flex flex-1 flex-col gap-2 p-3 sm:p-4">
        <h3 className="m-0 line-clamp-2 text-sm sm:text-base">
          <Link href={href} className={linkClass}>
            {name}
          </Link>
        </h3>
        <div>
          <StatusPill tone={stock.tone} label={stock.label} />
        </div>
        {details && (
          <dl className="m-0 flex flex-col gap-0.5 text-xs">
            {details.map((detail) => (
              <div key={detail.label} className="flex flex-wrap justify-between gap-x-2">
                <dt className="text-muted">{detail.label}</dt>
                <dd className="m-0 tabular-nums">{detail.value}</dd>
              </div>
            ))}
          </dl>
        )}
        <div className="mt-auto border-t border-line pt-3">
          <p className="m-0 font-heading text-base font-bold tabular-nums sm:text-lg">
            {priceLabel}
            {priceUnit && <span className="ml-1 text-xs font-medium text-muted">{priceUnit}</span>}
          </p>
          {secondaryPriceLabel && <p className="m-0 text-xs text-muted">{secondaryPriceLabel}</p>}
        </div>
        {action && (
          <Button
            size="sm"
            fullWidth
            disabled={unavailable}
            onClick={action.onAction}
            className="z-(--z-raised) px-2"
          >
            {action.label}
          </Button>
        )}
      </div>
    </article>
  );
}

export interface CategoryCardProps extends LinkedCardProps {
  readonly description?: string;
  readonly ctaLabel: string;
}

export function CategoryCard({
  href,
  name,
  imageUrl,
  linkAs,
  description,
  ctaLabel,
}: CategoryCardProps) {
  const Link = linkAs ?? 'a';
  return (
    <article className={shellClass}>
      <CardImage url={imageUrl} fallback={Layers} ratio="aspect-4/3" />
      <div className="flex flex-1 flex-col gap-2 p-3 sm:p-4">
        <h3 className="m-0 line-clamp-2 text-sm sm:text-base">
          <Link href={href} className={linkClass}>
            {name}
          </Link>
        </h3>
        {description && <p className="m-0 line-clamp-2 text-xs text-muted">{description}</p>}
        <span
          aria-hidden="true"
          className="mt-auto flex items-center gap-1.5 text-xs font-semibold text-link"
        >
          {ctaLabel}
          <ArrowRight className="size-3.5 shrink-0" />
        </span>
      </div>
    </article>
  );
}
