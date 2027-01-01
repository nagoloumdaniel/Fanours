'use client';

import { LOCALES, SUPPORTED_LOCALES, useI18n } from '@fanours/i18n';
import { ThemeToggle } from '@fanours/ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { switchLocale } from '@/lib/locale';

export function LocaleSwitcher() {
  const { locale, t } = useI18n();
  const pathname = usePathname();
  return (
    <nav aria-label={t('nav.language')}>
      <ul className="m-0 flex list-none items-center p-0">
        {SUPPORTED_LOCALES.map((target) => (
          <li key={target}>
            <Link
              href={switchLocale(pathname, target)}
              hrefLang={target}
              lang={target}
              aria-label={`${LOCALES[target].short}, ${LOCALES[target].label}`}
              aria-current={target === locale ? 'true' : undefined}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-control px-2 text-sm text-muted no-underline hover:text-ink aria-[current]:font-semibold aria-[current]:text-primary"
            >
              {LOCALES[target].short}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function Preferences() {
  const { t } = useI18n();
  const label = (theme: string) => `${t('nav.theme')} : ${theme}`;
  return (
    <div className="flex items-center gap-1">
      <LocaleSwitcher />
      <ThemeToggle
        labels={{
          light: label(t('nav.theme.light')),
          dark: label(t('nav.theme.dark')),
          auto: label(t('nav.theme.auto')),
        }}
      />
    </div>
  );
}
