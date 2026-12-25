'use client';

import { useI18n } from '@fanours/i18n';
import { LoadError } from '@fanours/ui';

export default function ErrorPage({
  error,
  reset,
}: {
  readonly error: Error & { digest?: string };
  readonly reset: () => void;
}) {
  const { t } = useI18n();
  return (
    <main className="container-page flex min-h-dvh flex-col justify-center gap-3">
      <LoadError
        title={t('state.error.title')}
        description={t('state.error.description')}
        retryLabel={t('state.error.action')}
        onRetry={reset}
      />
      {error.digest && (
        <p className="m-0 text-center text-xs text-muted">
          {t('state.reference')} : {error.digest}
        </p>
      )}
    </main>
  );
}
