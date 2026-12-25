import { ChevronLeft, ChevronRight } from 'lucide-react';
import { IconButton } from './Button.js';
import { cx } from './primitives.js';

/** Première, dernière et voisines ; les autres deviennent des points de suspension. */
export function pageItems(page: number, pageCount: number): Array<number | 'gap'> {
  const items: Array<number | 'gap'> = [];
  let previous = 0;
  for (let p = 1; p <= pageCount; p += 1) {
    if (p !== 1 && p !== pageCount && Math.abs(p - page) > 1) continue;
    // Un trou d'une seule page affiche la page plutôt que « … ».
    if (p - previous === 2) items.push(p - 1);
    else if (p - previous > 2) items.push('gap');
    items.push(p);
    previous = p;
  }
  return items;
}

export interface PaginationProps {
  readonly page: number;
  readonly pageCount: number;
  readonly onPageChange: (page: number) => void;
  readonly label: string;
  readonly previousLabel: string;
  readonly nextLabel: string;
  readonly pageLabel: (page: number) => string;
}

export function Pagination({
  page,
  pageCount,
  onPageChange,
  label,
  previousLabel,
  nextLabel,
  pageLabel,
}: PaginationProps) {
  if (pageCount <= 1) return null;
  return (
    <nav aria-label={label} className="flex flex-wrap items-center justify-center gap-1">
      <IconButton
        label={previousLabel}
        icon={<ChevronLeft className="size-5" />}
        disabled={page <= 1}
        onClick={() => onPageChange(page - 1)}
      />
      {pageItems(page, pageCount).map((item, index) =>
        item === 'gap' ? (
          <span
            key={`gap-${String(index)}`}
            aria-hidden="true"
            className="px-1 text-muted max-sm:hidden"
          >
            …
          </span>
        ) : (
          <button
            key={item}
            type="button"
            aria-label={pageLabel(item)}
            aria-current={item === page ? 'page' : undefined}
            onClick={() => onPageChange(item)}
            className={cx(
              'min-h-11 min-w-11 rounded-control px-2 text-sm font-semibold tabular-nums',
              item === page ? 'bg-primary text-on-primary' : 'hover:bg-surface-secondary',
              // Sur mobile : première, courante et dernière seulement.
              item !== page && item !== 1 && item !== pageCount && 'max-sm:hidden',
            )}
          >
            {item}
          </button>
        ),
      )}
      <IconButton
        label={nextLabel}
        icon={<ChevronRight className="size-5" />}
        disabled={page >= pageCount}
        onClick={() => onPageChange(page + 1)}
      />
    </nav>
  );
}
