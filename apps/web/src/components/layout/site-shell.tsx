'use client';

import { useI18n, type MessageKey } from '@fanours/i18n';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { pathFor } from '@/lib/locale';
import { Brand } from './brand';
import { BottomNav, HeaderNav } from './navigation';
import { Preferences } from './preferences';

const LEGAL: ReadonlyArray<readonly [string, MessageKey]> = [
  ['conditions', 'legal.terms.title'],
  ['confidentialite', 'legal.privacy.title'],
  ['mentions-legales', 'legal.notice.title'],
  ['contact', 'contact.title'],
];

function Footer() {
  const { locale, t } = useI18n();
  return (
    <footer className="bg-surface-secondary pt-8 pb-[calc(var(--bottom-nav-height)+2rem)] md:pb-8">
      <div className="container-page flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <nav aria-label={t('footer.legal')}>
          <ul className="m-0 flex list-none flex-wrap gap-x-6 p-0">
            {LEGAL.map(([path, label]) => (
              <li key={path}>
                <Link
                  href={pathFor(locale, path)}
                  className="inline-flex min-h-11 items-center text-sm text-ink no-underline hover:underline"
                >
                  {t(label)}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        {/* Pages prérendues : au changement d’année, le texte du serveur reste sans erreur. */}
        <p suppressHydrationWarning className="m-0 text-sm text-muted">
          {t('footer.rights', { year: String(new Date().getFullYear()) })}
        </p>
      </div>
    </footer>
  );
}

export function SiteShell({ children }: { readonly children: ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#contenu" className="skip-link">
        {t('nav.skipToContent')}
      </a>
      <header className="glass sticky top-0 z-(--z-sticky) border-x-0 border-t-0">
        <div className="container-page flex h-(--header-height) items-center justify-between gap-2">
          <Brand />
          <HeaderNav />
          <Preferences />
        </div>
      </header>
      <main id="contenu" className="container-page flex-1 py-10 md:py-16">
        {children}
      </main>
      <Footer />
      <BottomNav />
    </div>
  );
}
