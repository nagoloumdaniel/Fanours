'use client';

import { useI18n } from '@fanours/i18n';
import { SystemState, buttonClass } from '@fanours/ui';
import { TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { pathFor } from '@/lib/locale';

export default function ErrorPage({
  error,
  reset,
}: {
  readonly error: Error & { digest?: string };
  readonly reset: () => void;
}) {
  const { locale, t } = useI18n();
  return (
    <main className="container-page flex min-h-dvh flex-col justify-center">
      <SystemState
        variant="error"
        headingLevel="h1"
        title={t('state.error.title')}
        description={t('state.error.description')}
        icon={<TriangleAlert className="size-6" />}
        actionLabel={t('state.error.action')}
        onAction={reset}
        action={
          <Link href={pathFor(locale)} className={buttonClass('ghost')}>
            {t('error.404.action')}
          </Link>
        }
        {...(error.digest ? { reference: error.digest, referenceLabel: t('state.reference') } : {})}
      />
    </main>
  );
}
