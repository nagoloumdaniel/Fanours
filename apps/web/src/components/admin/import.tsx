'use client';

import { useI18n } from '@fanours/i18n';
import { Button, Table } from '@fanours/ui';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useSubmit } from '@/lib/forms';
import { pathFor } from '@/lib/locale';
import { PageTitle } from './common';
import { useStaff } from './context';
import { Feedback } from './form';

interface Row {
  readonly line: number;
  readonly sku: string;
  readonly name: string;
  readonly status: 'new' | 'existing' | 'invalid';
  readonly issues: readonly string[];
}

const REQUIRED =
  'sku, title_fr, moq, order_multiple, origin_country, net_weight_g, gross_weight_g, length_mm, width_mm, height_mm';

export function ImportPage() {
  const { locale, t } = useI18n();
  const { csrfToken } = useStaff();
  const form = useSubmit({ validation_failed: 'bo.failed' });
  const [file, setFile] = useState<File>();
  const [rows, setRows] = useState<readonly Row[]>();
  const [done, setDone] = useState<{ created: number; skipped: number }>();
  const fresh = rows?.filter((row) => row.status === 'new').length ?? 0;

  const check = form.submit(async () => {
    if (!file) return;
    setDone(undefined);
    const found = await api<{ rows: Row[] }>('admin/catalog/import/preview', {
      file,
      csrf: csrfToken,
    });
    setRows(found.rows);
  });
  const apply = form.submit(async () => {
    if (!file) return;
    setDone(await api('admin/catalog/import', { file, csrf: csrfToken }));
    setRows(undefined);
  });

  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={t('bo.catalog.import')}>
        <p className="m-0 max-w-[65ch] text-muted">{t('bo.import.hint')}</p>
        <p className="m-0 max-w-[65ch] text-sm break-words text-muted">
          {t('bo.import.columns', { columns: REQUIRED })}
        </p>
      </PageTitle>
      <label className="flex flex-col gap-2 text-sm font-medium">
        {t('bo.import.file')}
        <input
          type="file"
          accept=".csv,text/csv"
          onChange={(event) => {
            const picked = event.target.files?.[0];
            // Certains systèmes annoncent un autre type pour un CSV.
            setFile(picked && new File([picked], picked.name, { type: 'text/csv' }));
            setRows(undefined);
            setDone(undefined);
            form.reset();
          }}
          className="max-w-full text-sm file:me-3 file:min-h-11 file:rounded-full file:border file:border-line file:bg-surface file:px-4 file:text-ink"
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" disabled={!file} loading={form.pending} onClick={() => check()}>
          {t('bo.import.check')}
        </Button>
        {fresh > 0 && (
          <Button variant="primary" loading={form.pending} onClick={() => apply()}>
            {t('bo.import.apply', { count: fresh })}
          </Button>
        )}
      </div>
      <Feedback error={form.error} />
      {done && (
        <p role="status" className="m-0">
          {t('bo.import.done', done)}{' '}
          <Link href={pathFor(locale, 'admin/catalogue')} className="text-link underline">
            {t('bo.nav.products')}
          </Link>
        </p>
      )}
      {rows && (
        <Table
          caption={t('bo.import.result')}
          rows={rows}
          getRowKey={(row) => String(row.line)}
          columns={[
            { key: 'line', header: t('bo.import.line'), render: (row) => row.line },
            { key: 'sku', header: t('bo.product.sku'), render: (row) => row.sku },
            {
              key: 'name',
              header: t('bo.product.name'),
              render: (row) => <span className="break-words">{row.name}</span>,
            },
            {
              key: 'status',
              header: t('bo.import.result'),
              render: (row) => (
                <span className={row.status === 'invalid' ? 'text-error' : undefined}>
                  {t(`bo.import.status.${row.status}`, { issues: row.issues.join(', ') })}
                </span>
              ),
            },
          ]}
        />
      )}
    </div>
  );
}
