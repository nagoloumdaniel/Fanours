'use client';

import { useI18n } from '@fanours/i18n';
import { Select, StatusPill, Table } from '@fanours/ui';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useCountries } from '@/lib/countries';
import { useFormats, useResource } from '@/lib/shop';
import { Failed } from '../shop/states';
import { ConfirmAction, Empty, FilterBar, PageTitle } from './common';
import { useStaff } from './context';
import type { Alert } from './types';

export function AlertsPage() {
  const { t } = useI18n();
  const { date } = useFormats();
  const { name } = useCountries();
  const { can, csrfToken } = useStaff();
  const found = useResource<Alert[]>('admin/compliance/alerts');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const needle = search.trim().toLowerCase();
  const rows = (found.data ?? []).filter(
    (row) =>
      (status === 'all' || row.status === status) &&
      `${row.ruleKey} ${name(row.countryCode)}`.toLowerCase().includes(needle),
  );
  const set = (id: string, next: string) => async () => {
    await api(`admin/compliance/alerts/${id}`, {
      body: { status: next },
      csrf: csrfToken,
      method: 'PATCH',
    });
    found.reload();
  };

  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={t('admin.nav.alerts')} />
      <FilterBar search={search} onSearch={setSearch}>
        <Select
          emptyLabel={t('common.noOptions')}
          label={t('admin.filter.status')}
          placeholder={t('admin.filter.all')}
          value={status}
          onChange={setStatus}
          options={[
            { value: 'all', label: t('admin.filter.all') },
            { value: 'open', label: t('admin.alerts.status.open') },
            { value: 'in_progress', label: t('admin.alerts.status.in_progress') },
          ]}
        />
      </FilterBar>
      {found.code ? (
        <Failed code={found.code} onRetry={found.reload} />
      ) : (
        <Table
          caption={t('admin.nav.alerts')}
          loading={!found.data}
          rows={rows}
          getRowKey={(row) => row.id}
          empty={<Empty />}
          columns={[
            {
              key: 'rule',
              header: t('admin.column.rule'),
              render: (row) => <span className="break-all">{row.ruleKey}</span>,
            },
            {
              key: 'country',
              header: t('admin.column.country'),
              render: (row) => name(row.countryCode),
            },
            {
              key: 'kind',
              header: t('admin.column.kind'),
              render: (row) => t(`admin.alerts.kind.${row.kind}`),
            },
            {
              key: 'severity',
              header: t('admin.column.severity'),
              render: (row) => (
                <StatusPill
                  tone={row.severity === 'blocker' ? 'error' : 'warning'}
                  label={t(`admin.alerts.severity.${row.severity}`)}
                />
              ),
            },
            { key: 'date', header: t('admin.column.date'), render: (row) => date(row.createdAt) },
            {
              key: 'status',
              header: t('admin.column.status'),
              render: (row) => t(`admin.alerts.status.${row.status}`),
            },
            {
              key: 'actions',
              header: t('admin.column.actions'),
              render: (row) =>
                can('customs_rule:update') ? (
                  <div className="flex flex-wrap justify-end gap-2">
                    {row.status === 'open' && (
                      <ConfirmAction
                        label={t('admin.alerts.take')}
                        onConfirm={set(row.id, 'in_progress')}
                      />
                    )}
                    <ConfirmAction
                      label={t('admin.alerts.resolve')}
                      onConfirm={set(row.id, 'resolved')}
                    />
                    <ConfirmAction
                      label={t('admin.alerts.dismiss')}
                      description={t('admin.alerts.dismiss.description')}
                      onConfirm={set(row.id, 'dismissed')}
                    />
                  </div>
                ) : (
                  '-'
                ),
            },
          ]}
        />
      )}
    </div>
  );
}
