'use client';

import { useI18n } from '@fanours/i18n';
import { Button, Checkbox, Input, Select, Table } from '@fanours/ui';
import { ORDER_STATUSES, type OrderStatus } from '@fanours/domain';
import { Download } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, ApiFailure, type FailureCode } from '@/lib/api';
import { useCountries } from '@/lib/countries';
import { downloadCsv } from '@/lib/download';
import { pathFor } from '@/lib/locale';
import { DISPLAY_CURRENCIES, query, useFormats } from '@/lib/shop';
import { OrderStatusPill } from '../pages/orders';
import { Failed } from '../shop/states';
import { Empty, FilterBar, PageTitle } from './common';
import { useStaff } from './context';

export interface OrderRow {
  readonly id: string;
  readonly number: string;
  readonly status: OrderStatus;
  readonly salesMode: string;
  readonly country: string;
  readonly currency: string;
  readonly totalMinor: number;
  readonly createdAt: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function OrdersPage() {
  const { locale, t } = useI18n();
  const { money, date } = useFormats();
  const { name, options: countries } = useCountries();
  const { can, csrfToken } = useStaff();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [country, setCountry] = useState('all');
  const [currency, setCurrency] = useState('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [rows, setRows] = useState<OrderRow[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [code, setCode] = useState<FailureCode>();
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());

  // Une saisie incomplète ne filtre pas encore : l'API la refuserait.
  const filters = {
    q: /^[A-Za-z0-9-]{1,20}$/.test(search.trim()) ? search.trim() : undefined,
    status: status === 'all' ? undefined : status,
    country: country === 'all' ? undefined : country,
    currency: currency === 'all' ? undefined : currency,
    from: DAY.test(from) ? from : undefined,
    to: DAY.test(to) ? to : undefined,
  };
  const path = `admin/orders?${query(filters)}`;

  const failed = (error: unknown) => setCode(error instanceof ApiFailure ? error.code : 'network');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setCode(undefined);
    setSelected(new Set());
    api<{ orders: OrderRow[]; next: string | null }>(path)
      .then(
        (found) => {
          if (!active) return;
          setRows(found.orders);
          setNext(found.next);
        },
        (error: unknown) => active && failed(error),
      )
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [path, attempt]);

  const more = async () => {
    const found = await api<{ orders: OrderRow[]; next: string | null }>(
      `${path}&after=${next}`,
    ).catch(failed);
    if (!found) return;
    setRows((current) => [...current, ...found.orders]);
    setNext(found.next);
  };

  const [truncated, setTruncated] = useState(false);
  const download = async () => {
    const body = selected.size > 0 ? { ids: [...selected] } : filters;
    const found = await api<{ csv: string; truncated: boolean }>('admin/orders/export', {
      body,
      csrf: csrfToken,
    }).catch(failed);
    if (!found) return;
    downloadCsv('commandes.csv', found.csv);
    setTruncated(found.truncated);
  };

  const toggle = (id: string, checked: boolean) =>
    setSelected((current) => {
      const copy = new Set(current);
      if (checked) copy.add(id);
      else copy.delete(id);
      return copy;
    });
  const all = (value: string) => ({ value, label: t('admin.filter.all') });

  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={t('bo.nav.orders')} />
      {truncated && (
        <p role="alert" className="m-0 font-semibold text-warning">
          {t('bo.export.truncated')}
        </p>
      )}
      <FilterBar search={search} onSearch={setSearch}>
        <Select
          emptyLabel={t('common.noOptions')}
          label={t('admin.filter.status')}
          placeholder={t('admin.filter.all')}
          value={status}
          onChange={setStatus}
          options={[
            all('all'),
            ...ORDER_STATUSES.map((value) => ({
              value,
              label: t(`order.status.${value as 'pending_payment'}`),
            })),
          ]}
        />
        <Select
          emptyLabel={t('common.noOptions')}
          label={t('admin.column.country')}
          placeholder={t('admin.filter.all')}
          value={country}
          onChange={setCountry}
          options={[all('all'), ...countries]}
        />
        <Select
          emptyLabel={t('common.noOptions')}
          label={t('bo.orders.currency')}
          placeholder={t('admin.filter.all')}
          value={currency}
          onChange={setCurrency}
          options={[all('all'), ...DISPLAY_CURRENCIES.map((value) => ({ value, label: value }))]}
        />
        <Input
          label={t('bo.orders.from')}
          placeholder="2026-01-31"
          value={from}
          onChange={setFrom}
        />
        <Input label={t('bo.orders.to')} placeholder="2026-12-31" value={to} onChange={setTo} />
      </FilterBar>
      {can('order:export') && (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="secondary"
            iconStart={<Download className="size-4" />}
            onClick={() => void download()}
          >
            {t(selected.size > 0 ? 'bo.orders.exportSelection' : 'bo.orders.export')}
          </Button>
          <p aria-live="polite" className="m-0 text-sm text-muted">
            {selected.size > 0 && t('bo.orders.selected', { count: selected.size })}
          </p>
        </div>
      )}
      {code ? (
        <Failed code={code} onRetry={() => setAttempt((n) => n + 1)} />
      ) : (
        <>
          <Table
            caption={t('bo.nav.orders')}
            loading={loading}
            rows={rows}
            getRowKey={(row) => row.id}
            empty={<Empty />}
            columns={[
              ...(can('order:export')
                ? [
                    {
                      key: 'select',
                      header: t('bo.orders.actions'),
                      render: (row: OrderRow) => (
                        <Checkbox
                          id={`select-${row.id}`}
                          hideLabel
                          label={t('bo.orders.select', { number: row.number })}
                          checked={selected.has(row.id)}
                          onChange={(checked) => toggle(row.id, checked)}
                        />
                      ),
                    },
                  ]
                : []),
              {
                key: 'number',
                header: t('bo.orders.number'),
                render: (row) => (
                  <Link
                    href={pathFor(locale, `admin/commandes/${row.id}`)}
                    className="inline-flex min-h-11 items-center font-semibold text-ink underline"
                  >
                    {row.number}
                  </Link>
                ),
              },
              { key: 'date', header: t('bo.orders.date'), render: (row) => date(row.createdAt) },
              {
                key: 'country',
                header: t('admin.column.country'),
                render: (row) => name(row.country),
              },
              {
                key: 'status',
                header: t('admin.column.status'),
                render: (row) => <OrderStatusPill status={row.status} />,
              },
              {
                key: 'total',
                header: t('bo.orders.total'),
                align: 'end',
                render: (row) => money(row.totalMinor, row.currency),
              },
            ]}
          />
          {next && (
            <div>
              <Button variant="secondary" onClick={() => void more()}>
                {t('bo.orders.more')}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
