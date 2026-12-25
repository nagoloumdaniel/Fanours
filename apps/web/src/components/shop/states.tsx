'use client';

import { useI18n } from '@fanours/i18n';
import { LoadError, Skeleton } from '@fanours/ui';
import type { FailureCode } from '@/lib/api';

export function Loading({ rows = 3 }: { readonly rows?: number }) {
  const { t } = useI18n();
  return (
    <div role="status" aria-busy="true" className="flex flex-col gap-4">
      <span className="sr-only">{t('common.loading')}</span>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-24" />
      ))}
    </div>
  );
}

export function Failed({
  code,
  onRetry,
}: {
  readonly code: FailureCode;
  readonly onRetry: () => void;
}) {
  const { t } = useI18n();
  return (
    <LoadError
      title={t('state.error.title')}
      description={t(code === 'network' ? 'auth.error.network' : `error.${code}`)}
      retryLabel={t('common.retry')}
      onRetry={onRetry}
    />
  );
}
