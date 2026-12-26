'use client';

import { useI18n } from '@fanours/i18n';
import { Select, StatusPill, Table } from '@fanours/ui';
import Link from 'next/link';
import { useState } from 'react';
import { useCountries } from '@/lib/countries';
import { pathFor } from '@/lib/locale';
import { useFormats, useResource } from '@/lib/shop';
import { Failed } from '../shop/states';
import { Empty, FilterBar, PageTitle } from './common';
import type { BoardRow } from './types';

export function ShipmentsPage() {
  const { locale, t } = useI18n();
  const { date } = useFormats();
  const { name } = useCountries();
  const found = useResource<{ orders: BoardRow[] }>('admin/shipments');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const all = found.data?.orders ?? [];
  const needle = search.trim().toLowerCase();
  const rows = all.filter(
    (row) =>
      (status === 'all' || row.status === status) &&
      `${row.number} ${row.trackingNumber ?? ''}`.toLowerCase().includes(needle),
  );

  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={t('admin.nav.shipments')} />
      <FilterBar search={search} onSearch={setSearch}>
        <Select
          emptyLabel={t('common.noOptions')}
          label={t('admin.filter.status')}
          placeholder={t('admin.filter.all')}
          value={status}
          onChange={setStatus}
          options={[
            { value: 'all', label: t('admin.filter.all') },
            ...[...new Set(all.map((row) => row.status))].map((value) => ({
              value,
              label: t(`order.status.${value}`),
            })),
          ]}
        />
      </FilterBar>
      {found.code ? (
        <Failed code={found.code} onRetry={found.reload} />
      ) : (
        <Table
          caption={t('admin.nav.shipments')}
          loading={!found.data}
          rows={rows}
          getRowKey={(row) => row.orderId}
          empty={<Empty />}
          columns={[
            {
              key: 'number',
              header: t('admin.column.order'),
              render: (row) => (
                <Link
                  href={pathFor(locale, `admin/expeditions/${row.orderId}`)}
                  className="inline-flex min-h-11 items-center font-semibold text-ink underline"
                >
                  {row.number}
                </Link>
              ),
            },
            { key: 'date', header: t('admin.column.date'), render: (row) => date(row.createdAt) },
            {
              key: 'country',
              header: t('admin.column.country'),
              render: (row) => name(row.country),
            },
            {
              key: 'status',
              header: t('admin.column.status'),
              render: (row) => (
                <StatusPill tone="neutral" label={t(`order.status.${row.status}`)} />
              ),
            },
            {
              key: 'tracking',
              header: t('admin.column.tracking'),
              render: (row) =>
                row.shipmentStatus ? t(`shipment.status.${row.shipmentStatus}`) : '-',
            },
          ]}
        />
      )}
    </div>
  );
}
