'use client';

import { useI18n } from '@fanours/i18n';
import type { ReactNode } from 'react';
import { CartonStack } from '../carton-stack';
import { Brand } from '../layout/brand';
import { Preferences } from '../layout/preferences';

/** Deux moitiés sur grand écran, une colonne sous 1024 px. La page ne défile pas. */
export function AuthShell({ children }: { readonly children: ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="grid min-h-dvh grid-cols-1 lg:grid-cols-2">
      <div className="flex min-w-0 flex-col px-4 sm:px-8">
        <header className="flex h-(--header-height) items-center justify-between gap-2">
          <Brand />
          <Preferences />
        </header>
        <main className="mx-auto flex w-full max-w-100 flex-1 flex-col justify-center pb-4">
          {children}
        </main>
      </div>
      <aside className="hidden flex-col items-center justify-center gap-10 bg-linear-to-r from-canvas to-surface-secondary p-12 lg:flex">
        <div className="flex max-w-md flex-col gap-4">
          <p className="m-0 font-heading text-3xl leading-tight font-extrabold text-balance">
            {t('home.title')}
          </p>
          <p className="m-0 text-muted">{t('home.subtitle')}</p>
        </div>
        <CartonStack className="w-full max-w-md text-muted" />
      </aside>
    </div>
  );
}
