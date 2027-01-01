'use client';

import { useI18n } from '@fanours/i18n';
import { FileText } from 'lucide-react';
import { pathFor } from '@/lib/locale';
import { useSession } from '@/lib/session';
import { useResource } from '@/lib/shop';
import type { Invoice } from '@/lib/shop-types';
import { InvoiceList } from '../shop/invoice-list';
import { Failed, Loading } from '../shop/states';
import { LinkState } from './link-state';
import { PageTitle } from '../shared/page-title';

export function InvoicesPage() {
  const { locale, t } = useI18n();
  const { session, failed, retry } = useSession((found) => found.state === 'authenticated');
  const found = useResource<{ invoices: Invoice[] }>(session ? 'invoices' : null);
  const broken = failed || found.code;

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageTitle title={t('invoices.title')} />
      {broken ? (
        <Failed code={found.code ?? 'network'} onRetry={found.code ? found.reload : retry} />
      ) : !session || !found.data ? (
        <Loading />
      ) : found.data.invoices.length === 0 ? (
        <LinkState
          variant="empty"
          headingLevel="h2"
          title={t('invoices.empty.title')}
          description={t('invoices.empty.description')}
          icon={<FileText className="size-6" />}
          href={pathFor(locale, 'commandes')}
          label={t('orders.title')}
        />
      ) : (
        <InvoiceList invoices={found.data.invoices} csrf={session.csrfToken} withOrder />
      )}
    </div>
  );
}
