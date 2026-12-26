'use client';

import { useI18n } from '@fanours/i18n';
import { Button, Select, StatusPill, Table, buttonClass } from '@fanours/ui';
import { Download, Plus, Upload } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '@/lib/api';
import { downloadCsv } from '@/lib/download';
import { pathFor } from '@/lib/locale';
import { query, useResource } from '@/lib/shop';
import { Failed } from '../shop/states';
import { Empty, FilterBar, PageTitle } from './common';
import { useStaff } from './context';

export const PRODUCT_STATUSES = [
  'draft',
  'in_review',
  'published',
  'suspended',
  'archived',
] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

export const statusTone = (status: ProductStatus) =>
  status === 'published' ? 'success' : status === 'suspended' ? 'warning' : 'neutral';

interface Row {
  readonly id: string;
  readonly sku: string;
  readonly name: string | null;
  readonly status: ProductStatus;
}

export function ProductsAdminPage() {
  const { locale, t } = useI18n();
  const { can } = useStaff();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  // Curseurs des pages précédentes : le dernier est celui de la page affichée.
  const [cursors, setCursors] = useState<string[]>([]);
  const found = useResource<Row[]>(
    `admin/products?${query({
      q: search.trim() || undefined,
      status: status === 'all' ? undefined : status,
      after: cursors.at(-1),
      limit: '50',
    })}`,
  );
  const rows = found.data ?? [];
  const [truncated, setTruncated] = useState(false);

  const download = async () => {
    const file = await api<{ csv: string; truncated: boolean }>('admin/catalog/export');
    downloadCsv('catalogue.csv', file.csv);
    setTruncated(file.truncated);
  };

  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={t('bo.nav.products')}>
        <div className="flex flex-wrap gap-2">
          {can('product:create') && (
            <>
              <Link
                href={pathFor(locale, 'admin/catalogue/nouveau')}
                className={buttonClass('primary')}
              >
                <Plus aria-hidden="true" className="size-4" />
                {t('bo.product.new')}
              </Link>
              <Link
                href={pathFor(locale, 'admin/catalogue/import')}
                className={buttonClass('secondary')}
              >
                <Upload aria-hidden="true" className="size-4" />
                {t('bo.catalog.import')}
              </Link>
            </>
          )}
          {can('product:export') && (
            <Button
              variant="secondary"
              iconStart={<Download className="size-4" />}
              onClick={() => void download()}
            >
              {t('bo.catalog.export')}
            </Button>
          )}
        </div>
      </PageTitle>
      {truncated && (
        <p role="alert" className="m-0 font-semibold text-warning">
          {t('bo.export.truncated')}
        </p>
      )}
      <FilterBar
        search={search}
        onSearch={(value) => {
          setSearch(value);
          setCursors([]);
        }}
      >
        <Select
          emptyLabel={t('common.noOptions')}
          label={t('admin.filter.status')}
          placeholder={t('admin.filter.all')}
          value={status}
          onChange={(value) => {
            setStatus(value);
            setCursors([]);
          }}
          options={[
            { value: 'all', label: t('admin.filter.all') },
            ...PRODUCT_STATUSES.map((value) => ({
              value,
              label: t(`bo.product.status.${value}`),
            })),
          ]}
        />
      </FilterBar>
      {found.code ? (
        <Failed code={found.code} onRetry={found.reload} />
      ) : (
        <Table
          caption={t('bo.nav.products')}
          loading={!found.data}
          rows={rows}
          getRowKey={(row) => row.id}
          empty={<Empty />}
          columns={[
            {
              key: 'name',
              header: t('bo.product.name'),
              render: (row) => (
                <Link
                  href={pathFor(locale, `admin/catalogue/${row.id}`)}
                  className="inline-flex min-h-11 items-center font-semibold break-words text-ink underline"
                >
                  {row.name ?? row.sku}
                </Link>
              ),
            },
            { key: 'sku', header: t('bo.product.sku'), render: (row) => row.sku },
            {
              key: 'status',
              header: t('admin.column.status'),
              render: (row) => (
                <StatusPill
                  tone={statusTone(row.status)}
                  label={t(`bo.product.status.${row.status}`)}
                />
              ),
            },
          ]}
        />
      )}
      <div className="flex gap-2">
        {cursors.length > 0 && (
          <Button variant="secondary" onClick={() => setCursors(cursors.slice(0, -1))}>
            {t('common.previous')}
          </Button>
        )}
        {rows.length === 50 && (
          <Button variant="secondary" onClick={() => setCursors([...cursors, rows[49]!.sku])}>
            {t('common.next')}
          </Button>
        )}
      </div>
    </div>
  );
}
