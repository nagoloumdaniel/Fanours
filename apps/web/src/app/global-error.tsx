'use client';

import { createTranslator, DEFAULT_LOCALE } from '@fanours/i18n';
import { LoadError } from '@fanours/ui';
import './globals.css';

/** Dernier recours : la langue n'est plus connue. */
export default function GlobalError({ reset }: { readonly reset: () => void }) {
  const t = createTranslator(DEFAULT_LOCALE);
  return (
    <html lang={DEFAULT_LOCALE}>
      <body>
        <main className="container-page flex min-h-dvh flex-col justify-center">
          <LoadError
            title={t('state.error.title')}
            description={t('state.error.description')}
            retryLabel={t('state.error.action')}
            onRetry={reset}
          />
        </main>
      </body>
    </html>
  );
}
