'use client';

import { useI18n } from '@fanours/i18n';
import Link from 'next/link';
import { pathFor } from '@/lib/locale';

/** Logo provisoire (lettre F en blocs), en attendant le logo définitif. */
export function Brand() {
  const { locale, t } = useI18n();
  return (
    <Link
      href={pathFor(locale)}
      className="inline-flex min-h-11 items-center gap-2 font-heading text-lg font-extrabold text-ink no-underline"
    >
      <svg viewBox="0 0 32 32" className="size-8" aria-hidden="true">
        <rect width="32" height="32" rx="9" className="fill-primary" />
        <g className="fill-on-primary">
          <rect x="9" y="7" width="5" height="18" rx="1.5" />
          <rect x="15" y="7" width="9" height="5" rx="1.5" />
          <rect x="15" y="14" width="6" height="5" rx="1.5" />
        </g>
      </svg>
      {t('app.name')}
    </Link>
  );
}
