'use client';

import { useI18n } from '@fanours/i18n';
import { Button, LoadError, Skeleton, StatusPill, buttonClass, cardClass } from '@fanours/ui';
import {
  Bell,
  Building2,
  Database,
  LogOut,
  MapPin,
  Package,
  ReceiptText,
  Settings,
  ShieldCheck,
} from 'lucide-react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { useSubmit } from '@/lib/forms';
import { pathFor } from '@/lib/locale';
import { useSession } from '@/lib/session';
import { useResource } from '@/lib/shop';
import { Failed, Loading } from '../shop/states';
import { FormError } from '../auth/parts';
import { PageTitle } from '../shared/page-title';
import { NavGrid } from '../shared/nav-grid';

export function AccountPage() {
  const { locale, t } = useI18n();
  const form = useSubmit();
  const { session, failed, retry } = useSession((found) => found.state === 'authenticated');
  const inbox = useResource<{ unread: number }>(session ? 'notifications?filter=unread' : null);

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
      <PageTitle title={t('account.title')} />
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
          <dd className="m-0 mt-1 flex flex-wrap items-center gap-3">
            <StatusPill
              tone={mfaEnabled ? 'success' : 'neutral'}
              label={t(mfaEnabled ? 'account.mfa.on' : 'account.mfa.off')}
            />
            {!mfaEnabled && (
              <Link href={pathFor(locale, 'mfa/setup')} className={buttonClass('primary', 'sm')}>
                {t('account.mfa.enable')}
              </Link>
            )}
          </dd>
        </div>
      </dl>
      <Overview />
      <NavGrid
        label={t('account.title')}
        items={[
          { path: 'commandes', label: t('orders.title'), icon: Package },
          { path: 'factures', label: t('account.invoices'), icon: ReceiptText },
          { path: 'account/adresses', label: t('address.title'), icon: MapPin },
          { path: 'account/professionnel', label: t('business.title'), icon: Building2 },
          {
            path: 'notifications',
            label:
              inbox.data && inbox.data.unread > 0
                ? `${t('account.notifications')} · ${t('notifications.count', { count: inbox.data.unread })}`
                : t('account.notifications'),
            icon: Bell,
          },
          { path: 'account/security', label: t('account.security'), icon: ShieldCheck },
          { path: 'account/preferences', label: t('account.preferences'), icon: Settings },
          { path: 'account/data', label: t('account.data'), icon: Database },
        ]}
      />
      <div className="flex flex-wrap gap-3">
        {session.roles.length > 0 && (
          <Link
            href={pathFor(locale, 'admin')}
            className={buttonClass(mfaEnabled ? 'primary' : 'secondary')}
          >
            {t('admin.open')}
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

const COUNTS = ['openOrders', 'awaitingPayment', 'activeQuotes', 'invoices'] as const;

function Overview() {
  const { t } = useI18n();
  const found = useResource<Record<(typeof COUNTS)[number], number>>('account/overview');
  if (found.code) return <Failed code={found.code} onRetry={found.reload} />;
  if (!found.data) return <Loading />;
  const counts = found.data;
  return (
    <dl className="m-0 grid grid-cols-2 gap-3">
      {COUNTS.map((key) => (
        <div key={key} className={cardClass}>
          <dt className="text-sm text-muted">{t(`account.count.${key}`)}</dt>
          <dd className="m-0 text-2xl font-semibold tabular-nums">{counts[key]}</dd>
        </div>
      ))}
    </dl>
  );
}
