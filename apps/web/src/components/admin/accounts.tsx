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
import { useStaff } from './context';
import type { AccountRow, BusinessStatus } from './types';

export const TONE: Record<BusinessStatus, 'warning' | 'success' | 'error'> = {
  pending: 'warning',
  approved: 'success',
  rejected: 'error',
  suspended: 'error',
};
const STATUSES = Object.keys(TONE) as BusinessStatus[];

export function AccountsPage() {
  const { locale, t } = useI18n();
  const { date } = useFormats();
  const { name } = useCountries();
  const { can } = useStaff();
  const found = useResource<{ accounts: AccountRow[] }>('admin/business-accounts');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const needle = search.trim().toLowerCase();
  const rows = (found.data?.accounts ?? []).filter(
    (row) =>
      (status === 'all' || row.status === status) && row.legalName.toLowerCase().includes(needle),
  );
  // Le dossier complet demande le droit de revue : sans lui, la liste reste en lecture.
  const reviewer = can('business_account:update');

  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={t('admin.nav.accounts')} />
      <FilterBar search={search} onSearch={setSearch}>
        <Select
          emptyLabel={t('common.noOptions')}
          label={t('admin.filter.status')}
          placeholder={t('admin.filter.all')}
          value={status}
          onChange={setStatus}
          options={[
            { value: 'all', label: t('admin.filter.all') },
            ...STATUSES.map((value) => ({ value, label: t(`business.status.${value}`) })),
          ]}
        />
      </FilterBar>
      {found.code ? (
        <Failed code={found.code} onRetry={found.reload} />
      ) : (
        <Table
          caption={t('admin.nav.accounts')}
          loading={!found.data}
          rows={rows}
          getRowKey={(row) => row.id}
          empty={<Empty />}
          columns={[
            {
              key: 'company',
              header: t('admin.column.company'),
              render: (row) =>
                reviewer ? (
                  <Link
                    href={pathFor(locale, `admin/clients/${row.id}`)}
                    className="inline-flex min-h-11 items-center font-semibold break-words text-ink underline"
                  >
                    {row.legalName}
                  </Link>
                ) : (
                  <span className="break-words">{row.legalName}</span>
                ),
            },
            {
              key: 'country',
              header: t('admin.column.country'),
              render: (row) => name(row.country),
            },
            {
              key: 'status',
              header: t('admin.column.status'),
              render: (row) => (
                <StatusPill
                  tone={TONE[row.status]}
                  label={t(
                    row.infoRequested
                      ? 'business.status.needs_information'
                      : `business.status.${row.status}`,
                  )}
                />
              ),
            },
            {
              key: 'updated',
              header: t('admin.column.updated'),
              render: (row) => date(row.updatedAt),
            },
          ]}
        />
      )}
    </div>
  );
}
