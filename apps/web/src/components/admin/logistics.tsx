'use client';

import { useI18n } from '@fanours/i18n';
import { StatusPill, Table } from '@fanours/ui';
import Link from 'next/link';
import { useCountries } from '@/lib/countries';
import { pathFor } from '@/lib/locale';
import { useFormats, useResource } from '@/lib/shop';
import { Failed } from '../shop/states';
import { Empty, PageTitle, Section, linkClass } from './common';
import { useStaff } from './context';

interface Waiting {
  readonly orderId: string;
  readonly number: string;
  readonly status: string;
  readonly country: string;
  readonly incoterm: string;
  readonly days: number;
}
interface Blocked {
  readonly id: string;
  readonly orderId: string;
  readonly number: string;
  readonly country: string;
  readonly carrier: string;
  readonly trackingNumber: string;
  readonly status: 'customs_hold' | 'action_required' | 'exception' | 'returned';
  readonly days: number;
}
interface Due {
  readonly id: string;
  readonly ruleId: string;
  readonly key: string;
  readonly country: string;
  readonly reviewDueAt: string | null;
  readonly validTo: string | null;
  readonly expired: boolean;
}

export function LogisticsPage() {
  const { t } = useI18n();
  const { can } = useStaff();
  return (
    <div className="flex flex-col gap-8">
      <PageTitle title={t('bo.nav.logistics')} />
      <Exceptions />
      <ToShip />
      {can('customs_rule:read') && <ReviewDue />}
    </div>
  );
}

function OrderLink({ id, number }: { readonly id: string; readonly number: string }) {
  const { locale } = useI18n();
  return (
    <Link href={pathFor(locale, `admin/expeditions/${id}`)} className={linkClass}>
      {number}
    </Link>
  );
}

function Exceptions() {
  const { t } = useI18n();
  const { name } = useCountries();
  const found = useResource<Blocked[]>('admin/logistics/exceptions');
  return (
    <Section title={t('bo.logistics.exceptions')}>
      {found.code ? (
        <Failed code={found.code} onRetry={found.reload} />
      ) : (
        <Table
          caption={t('bo.logistics.exceptions')}
          loading={!found.data}
          rows={found.data ?? []}
          getRowKey={(row) => row.id}
          empty={<Empty />}
          columns={[
            {
              key: 'order',
              header: t('bo.col.order'),
              render: (row) => <OrderLink id={row.orderId} number={row.number} />,
            },
            { key: 'country', header: t('bo.col.country'), render: (row) => name(row.country) },
            {
              key: 'status',
              header: t('bo.col.status'),
              render: (row) => (
                <StatusPill tone="warning" label={t(`shipment.status.${row.status}`)} />
              ),
            },
            {
              key: 'action',
              header: t('bo.col.action'),
              render: (row) => t(`bo.logistics.do.${row.status}`),
            },
            { key: 'age', header: t('bo.col.age'), align: 'end', render: (row) => row.days },
          ]}
        />
      )}
    </Section>
  );
}

function ToShip() {
  const { t } = useI18n();
  const { name } = useCountries();
  const found = useResource<Waiting[]>('admin/logistics/to-ship');
  return (
    <Section title={t('bo.logistics.toShip')}>
      {found.code ? (
        <Failed code={found.code} onRetry={found.reload} />
      ) : (
        <Table
          caption={t('bo.logistics.toShip')}
          loading={!found.data}
          rows={found.data ?? []}
          getRowKey={(row) => row.orderId}
          empty={<Empty />}
          columns={[
            {
              key: 'order',
              header: t('bo.col.order'),
              render: (row) => <OrderLink id={row.orderId} number={row.number} />,
            },
            { key: 'country', header: t('bo.col.country'), render: (row) => name(row.country) },
            { key: 'incoterm', header: t('bo.quotes.incoterm'), render: (row) => row.incoterm },
            {
              key: 'status',
              header: t('bo.col.status'),
              render: (row) => t(`order.status.${row.status as 'paid'}`),
            },
            { key: 'age', header: t('bo.col.age'), align: 'end', render: (row) => row.days },
          ]}
        />
      )}
    </Section>
  );
}

function ReviewDue() {
  const { locale, t } = useI18n();
  const { can } = useStaff();
  const { date } = useFormats();
  const { name } = useCountries();
  const found = useResource<Due[]>('admin/compliance/review-due');
  return (
    <Section title={t('bo.logistics.review')}>
      {found.code ? (
        <Failed code={found.code} onRetry={found.reload} />
      ) : (
        <Table
          caption={t('bo.logistics.review')}
          loading={!found.data}
          rows={found.data ?? []}
          getRowKey={(row) => row.id}
          empty={<Empty />}
          columns={[
            {
              key: 'rule',
              header: t('bo.col.reference'),
              render: (row) => (
                <Link href={pathFor(locale, 'admin/douane/regles')} className={linkClass}>
                  {row.key}
                </Link>
              ),
            },
            { key: 'country', header: t('bo.col.country'), render: (row) => name(row.country) },
            {
              key: 'due',
              header: t('bo.logistics.due'),
              render: (row) => {
                const when = row.validTo ?? row.reviewDueAt;
                return when ? date(when) : '-';
              },
            },
            {
              key: 'status',
              header: t('bo.col.status'),
              render: (row) => (
                <StatusPill
                  tone={row.expired ? 'error' : 'warning'}
                  label={t(row.expired ? 'bo.logistics.expired' : 'bo.logistics.soon')}
                />
              ),
            },
            ...(can('audit_log:read')
              ? [
                  {
                    key: 'history',
                    header: t('bo.logistics.history'),
                    render: (row: Due) => (
                      <Link
                        href={pathFor(locale, `admin/journal?objectId=${row.ruleId}`)}
                        className={linkClass}
                      >
                        {t('bo.open')}
                      </Link>
                    ),
                  },
                ]
              : []),
          ]}
        />
      )}
    </Section>
  );
}
