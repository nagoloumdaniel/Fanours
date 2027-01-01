'use client';

import { useI18n } from '@fanours/i18n';
import { cardClass } from '@fanours/ui';
import { ChevronRight, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { pathFor } from '@/lib/locale';

export interface NavCard {
  readonly path: string;
  readonly label: string;
  readonly icon: LucideIcon;
}

/** Rubriques d'un espace : une colonne sur mobile, deux ensuite. */
export function NavGrid({
  label,
  items,
}: {
  readonly label: string;
  readonly items: readonly NavCard[];
}) {
  const { locale } = useI18n();
  return (
    <nav aria-label={label}>
      <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2">
        {items.map(({ path, label: name, icon: Icon }) => (
          <li key={path} className="grid min-w-0">
            <Link
              href={pathFor(locale, path)}
              className={`${cardClass} flex min-h-14 items-center gap-3 text-sm font-semibold text-ink no-underline hover:border-primary hover:bg-surface-secondary`}
            >
              <Icon aria-hidden="true" className="size-5 shrink-0 text-muted" />
              <span className="min-w-0 flex-1 break-words">{name}</span>
              <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted" />
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
