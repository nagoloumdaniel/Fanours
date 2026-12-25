'use client';

import { useI18n } from '@fanours/i18n';
import Link from 'next/link';
import { pathFor } from '@/lib/locale';

/** Nom en texte : aucun logo n'a encore été fourni. */
export function Brand() {
  const { locale, t } = useI18n();
  return (
    <Link
      href={pathFor(locale)}
      className="inline-flex min-h-11 items-center font-heading text-lg font-extrabold text-ink no-underline"
    >
      {t('app.name')}
    </Link>
  );
}
