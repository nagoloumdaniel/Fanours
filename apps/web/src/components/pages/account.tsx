'use client';

import { useI18n } from '@fanours/i18n';
import { Button, LoadError, Skeleton, StatusPill, buttonClass } from '@fanours/ui';
import { LogOut } from 'lucide-react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { useSubmit } from '@/lib/forms';
import { pathFor } from '@/lib/locale';
import { useSession } from '@/lib/session';
import { FormError } from '../auth/parts';

export function AccountPage() {
  const { locale, t } = useI18n();
  const form = useSubmit();
  const { session, failed, retry } = useSession((found) => found.state === 'authenticated');

  if (failed) {
    return (
      <LoadError
        title={t('state.error.title')}
        description={t('auth.error.network')}
        retryLabel={t('common.retry')}
        onRetry={retry}
      />
    );
  }
  if (!session) {
    return (
      <div role="status" aria-busy="true" className="flex max-w-xl flex-col gap-4">
        <span className="sr-only">{t('common.loading')}</span>
        <Skeleton className="h-9 w-1/2" />
        <Skeleton className="h-40" />
      </div>
    );
  }

  const signOut = form.submit(async () => {
    await api('auth/signout', { body: {}, csrf: session.csrfToken });
    // Rechargement complet : rien du compte ne reste en mémoire.
    window.location.assign(pathFor(locale, 'login'));
  });
  const { email, displayName, mfaEnabled } = session.user;

  return (
    <div className="flex max-w-xl flex-col gap-6">
      <h1 className="m-0 text-3xl">{t('account.title')}</h1>
      <FormError message={form.error} />
      <dl className="m-0 flex flex-col gap-5">
        <div>
          <dt className="text-sm text-muted">{t('account.email')}</dt>
          <dd className="m-0 font-semibold break-all">{email}</dd>
        </div>
        <div>
          <dt className="text-sm text-muted">{t('account.name')}</dt>
          <dd className="m-0 font-semibold break-words">{displayName ?? t('account.name.none')}</dd>
        </div>
        <div>
          <dt className="text-sm text-muted">{t('account.mfa')}</dt>
          <dd className="m-0 mt-1">
            <StatusPill
              tone={mfaEnabled ? 'success' : 'neutral'}
              label={t(mfaEnabled ? 'account.mfa.on' : 'account.mfa.off')}
            />
          </dd>
        </div>
      </dl>
      <nav aria-label={t('account.title')} className="flex flex-wrap gap-3">
        <Link href={pathFor(locale, 'commandes')} className={buttonClass('secondary')}>
          {t('orders.title')}
        </Link>
        <Link href={pathFor(locale, 'account/adresses')} className={buttonClass('secondary')}>
          {t('address.title')}
        </Link>
        <Link href={pathFor(locale, 'account/professionnel')} className={buttonClass('secondary')}>
          {t('business.title')}
        </Link>
        <Link href={pathFor(locale, 'factures')} className={buttonClass('secondary')}>
          {t('account.invoices')}
        </Link>
        <Link href={pathFor(locale, 'notifications')} className={buttonClass('secondary')}>
          {t('account.notifications')}
        </Link>
      </nav>
      <div className="flex flex-wrap gap-3">
        {session.roles.length > 0 && (
          <Link href={pathFor(locale, 'admin')} className={buttonClass('primary')}>
            {t('admin.open')}
          </Link>
        )}
        {!mfaEnabled && (
          <Link href={pathFor(locale, 'mfa/setup')} className={buttonClass('primary')}>
            {t('account.mfa.enable')}
          </Link>
        )}
        <Button
          variant="secondary"
          iconStart={<LogOut className="size-4" />}
          onClick={() => signOut()}
          disabled={form.pending}
        >
          {t('auth.signout')}
        </Button>
      </div>
    </div>
  );
}
