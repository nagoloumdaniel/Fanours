'use client';

import { useI18n } from '@fanours/i18n';
import { Button, Input, Select, StatusPill, Table } from '@fanours/ui';
import Link from 'next/link';
import { useState } from 'react';
import { api, STEP_UP_EVENT } from '@/lib/api';
import { useCountries } from '@/lib/countries';
import { pathFor } from '@/lib/locale';
import { query, useFormats, useResource } from '@/lib/shop';
import { Failed, Loading } from '../shop/states';
import { TONE } from './accounts';
import { ConfirmAction, Empty, FourEyes, PageTitle, Section, cardClass, linkClass } from './common';
import { useStaff } from './context';
import { Feedback, useSave } from './form';
import type { Approval, BusinessStatus } from './types';

interface Customer {
  readonly id: string;
  readonly email: string;
  readonly createdAt: string;
  readonly company: string | null;
  readonly country: string | null;
  readonly businessStatus: BusinessStatus | null;
}

export function CustomersPage() {
  const { locale, t } = useI18n();
  const { date } = useFormats();
  const { name } = useCountries();
  const [q, setQ] = useState('');
  const [segment, setSegment] = useState('all');
  const [page, setPage] = useState(1);
  const found = useResource<{ customers: Customer[]; hasMore: boolean }>(
    `admin/customers?${query({
      q: q.trim(),
      segment: segment === 'all' ? '' : segment,
      page: String(page),
    })}`,
  );
  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={t('bo.nav.customers')} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Input
          type="search"
          maxLength={120}
          label={t('bo.customers.search')}
          placeholder={t('bo.customers.search.placeholder')}
          value={q}
          onChange={(value) => {
            setQ(value);
            setPage(1);
          }}
        />
        <Select
          emptyLabel={t('common.noOptions')}
          label={t('bo.customers.segment')}
          placeholder={t('admin.filter.all')}
          value={segment}
          onChange={(value) => {
            setSegment(value);
            setPage(1);
          }}
          options={[
            { value: 'all', label: t('admin.filter.all') },
            { value: 'b2c', label: t('bo.customers.segment.b2c') },
            { value: 'b2b', label: t('bo.customers.segment.b2b') },
          ]}
        />
      </div>
      {found.code ? (
        <Failed code={found.code} onRetry={found.reload} />
      ) : (
        <Table
          caption={t('bo.nav.customers')}
          loading={!found.data}
          rows={found.data?.customers ?? []}
          getRowKey={(row) => row.id}
          empty={<Empty />}
          columns={[
            {
              key: 'email',
              header: t('bo.col.email'),
              render: (row) => (
                <Link href={pathFor(locale, `admin/acheteurs/${row.id}`)} className={linkClass}>
                  {row.email}
                </Link>
              ),
            },
            { key: 'company', header: t('bo.col.company'), render: (row) => row.company ?? '-' },
            {
              key: 'country',
              header: t('bo.col.country'),
              render: (row) => (row.country ? name(row.country) : '-'),
            },
            {
              key: 'status',
              header: t('bo.col.status'),
              render: (row) =>
                row.businessStatus ? (
                  <StatusPill
                    tone={TONE[row.businessStatus]}
                    label={t(`business.status.${row.businessStatus}`)}
                  />
                ) : (
                  t('bo.customers.segment.b2c')
                ),
            },
            { key: 'date', header: t('bo.col.date'), render: (row) => date(row.createdAt) },
          ]}
        />
      )}
      <div className="flex gap-2">
        {page > 1 && (
          <Button variant="secondary" size="sm" onClick={() => setPage(page - 1)}>
            {t('bo.previous')}
          </Button>
        )}
        {found.data?.hasMore && (
          <Button variant="secondary" size="sm" onClick={() => setPage(page + 1)}>
            {t('bo.more')}
          </Button>
        )}
      </div>
    </div>
  );
}

interface Sheet {
  readonly customer: {
    readonly id: string;
    readonly email: string;
    readonly displayName: string | null;
    readonly createdAt: string;
  };
  readonly business: {
    readonly id: string;
    readonly legalName: string;
    readonly country: string;
    readonly status: BusinessStatus;
  } | null;
  readonly orders:
    | readonly {
        id: string;
        number: string;
        status: string;
        currency: string;
        total: number;
        createdAt: string;
      }[]
    | null;
  readonly payments:
    | readonly {
        id: string;
        orderNumber: string;
        status: string;
        currency: string;
        amount: number;
        createdAt: string;
      }[]
    | null;
  readonly documents: readonly { id: string; fileName: string; uploadedAt: string }[] | null;
  readonly documentsLocked: boolean;
  readonly prices:
    | readonly {
        id: string;
        sku: string | null;
        currency: string;
        minQty: number;
        unitAmount: number | null;
        discountBps: number | null;
      }[]
    | null;
}

export function CustomerPage({ id }: { readonly id: string }) {
  const { locale, t } = useI18n();
  const { money, date } = useFormats();
  const { name } = useCountries();
  const { can, csrfToken } = useStaff();
  const found = useResource<Sheet>(`admin/customers/${encodeURIComponent(id)}`);
  const restricted = <p className="m-0 text-muted">{t('bo.customers.restricted')}</p>;
  const none = <p className="m-0 text-muted">{t('bo.none')}</p>;
  const list = <T extends { id: string }>(
    rows: readonly T[] | null,
    render: (row: T) => React.ReactNode,
  ) =>
    rows === null ? (
      restricted
    ) : rows.length === 0 ? (
      none
    ) : (
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {rows.map((row) => (
          <li key={row.id} className={cardClass}>
            {render(row)}
          </li>
        ))}
      </ul>
    );

  if (found.code) return <Failed code={found.code} onRetry={found.reload} />;
  if (!found.data) return <Loading />;
  const { customer, business, orders, payments, documents, documentsLocked, prices } = found.data;
  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <PageTitle title={customer.email}>
        <p className="m-0 text-muted">
          {customer.displayName ? `${customer.displayName} · ` : ''}
          {date(customer.createdAt)}
        </p>
      </PageTitle>
      <Section title={t('bo.customers.business')}>
        {business ? (
          <div className={cardClass}>
            <p className="m-0 font-semibold break-words">{business.legalName}</p>
            <p className="m-0 text-sm">{name(business.country)}</p>
            <div>
              <StatusPill
                tone={TONE[business.status]}
                label={t(`business.status.${business.status}`)}
              />
            </div>
            {can('business_account:update') && (
              <Link href={pathFor(locale, `admin/clients/${business.id}`)} className={linkClass}>
                {t('bo.open')}
              </Link>
            )}
          </div>
        ) : (
          none
        )}
      </Section>
      <Section title={t('bo.customers.orders')}>
        {list(orders, (row) => (
          <>
            <Link href={pathFor(locale, `admin/commandes/${row.id}`)} className={linkClass}>
              {row.number}
            </Link>
            <p className="m-0 text-sm text-muted">
              {t(`order.status.${row.status as 'paid'}`)} · {money(row.total, row.currency)} ·{' '}
              {date(row.createdAt)}
            </p>
          </>
        ))}
      </Section>
      <Section title={t('bo.customers.payments')}>
        {list(payments, (row) => (
          <>
            <p className="m-0 font-semibold">{row.orderNumber}</p>
            <p className="m-0 text-sm text-muted">
              {money(row.amount, row.currency)} · {row.status} · {date(row.createdAt)}
            </p>
          </>
        ))}
      </Section>
      {business && (
        <Section title={t('bo.customers.documents')}>
          {documentsLocked ? (
            <div className="flex flex-col items-start gap-2">
              <p className="m-0 text-muted">{t('bo.customers.documentsLocked')}</p>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => window.dispatchEvent(new Event(STEP_UP_EVENT))}
              >
                {t('bo.stepUp.confirm')}
              </Button>
            </div>
          ) : (
            list(documents, (row) => (
              <>
                <p className="m-0 font-semibold break-all">{row.fileName}</p>
                <p className="m-0 text-sm text-muted">{date(row.uploadedAt)}</p>
              </>
            ))
          )}
        </Section>
      )}
      <Section title={t('bo.customers.prices')}>
        {list(prices, (row) => (
          <>
            <p className="m-0 font-semibold break-all">{row.sku ?? '-'}</p>
            <p className="m-0 text-sm text-muted">
              ≥ {row.minQty} ·{' '}
              {row.unitAmount === null
                ? `-${(row.discountBps ?? 0) / 100} %`
                : money(row.unitAmount, row.currency)}
            </p>
            {can('price_tier:create') && <EndRule id={row.id} />}
          </>
        ))}
        {can('price_tier:create') && <PriceRequest customerId={customer.id} />}
      </Section>
      {can('admin_role:update') && (
        <Section title={t('bo.customers.security')}>
          <p className="m-0 text-sm text-muted">{t('bo.customers.security.hint')}</p>
          <div>
            <ConfirmAction
              label={t('bo.customers.security.reset')}
              description={customer.email}
              onConfirm={async () => {
                await api(`admin/customers/${customer.id}/security-reset`, {
                  body: {},
                  csrf: csrfToken,
                });
                found.reload();
              }}
            />
          </div>
        </Section>
      )}
    </div>
  );
}

function EndRule({ id }: { readonly id: string }) {
  const { t } = useI18n();
  const { csrfToken } = useStaff();
  const form = useSave();
  return (
    <form
      onSubmit={form.submit(async () => {
        await api('admin/price-changes', {
          body: { action: 'end_customer_rule', ruleId: id },
          csrf: csrfToken,
        });
      })}
    >
      <Button type="submit" variant="secondary" size="sm" disabled={form.pending}>
        {t('bo.price.end')}
      </Button>
      <Feedback error={form.error} saved={form.saved} />
    </form>
  );
}

function PriceRequest({ customerId }: { readonly customerId: string }) {
  const { t } = useI18n();
  const { csrfToken } = useStaff();
  const [sku, setSku] = useState('');
  const [min, setMin] = useState('1');
  const [discount, setDiscount] = useState('');
  const [invalid, setInvalid] = useState(false);
  const form = useSave();
  return (
    <form
      noValidate
      className="grid gap-3 sm:grid-cols-3"
      onSubmit={form.submit(async () => {
        const bps = Math.round(Number(discount.replace(',', '.')) * 100);
        const wrong = !sku.trim() || !(Number(min) >= 1) || !(bps >= 1 && bps <= 9999);
        setInvalid(wrong);
        if (wrong) throw new Error('invalid');
        const variant = await api<{ productId: string; variantId: string }>(
          `admin/customers/variant?${query({ sku: sku.trim() })}`,
        );
        await api('admin/price-changes', {
          body: {
            action: 'customer_rule',
            ...variant,
            customerId,
            priceGroup: null,
            currency: 'EUR',
            minQty: Number(min),
            unitAmountMinor: null,
            discountBps: bps,
            priority: 1,
            validTo: null,
          },
          csrf: csrfToken,
        });
      })}
    >
      <Input
        label={t('bo.price.sku')}
        placeholder={t('bo.price.sku.placeholder')}
        value={sku}
        onChange={setSku}
      />
      <Input
        inputMode="numeric"
        label={t('bo.price.min')}
        placeholder={t('bo.price.min.placeholder')}
        value={min}
        onChange={setMin}
      />
      <Input
        inputMode="decimal"
        label={t('bo.price.discount')}
        placeholder={t('bo.price.discount.placeholder')}
        value={discount}
        onChange={setDiscount}
      />
      <div className="flex flex-col gap-2 sm:col-span-3">
        <Button type="submit" className="self-start" disabled={form.pending}>
          {t('bo.price.request')}
        </Button>
        <Feedback error={invalid ? t('admin.invalid') : form.error} />
        {form.saved && <p className="m-0 text-sm text-muted">{t('bo.price.sent')}</p>}
      </div>
    </form>
  );
}

/** Demandes de prix en attente, partagé avec l'écran des promotions. */
export function PriceApprovals({ onDone }: { readonly onDone: () => void }) {
  const { can } = useStaff();
  const found =
    useResource<Approval<{ action: string; code?: string; currency?: string }>[]>(
      'admin/price-changes',
    );
  const { t } = useI18n();
  if (found.code) return <Failed code={found.code} onRetry={found.reload} />;
  return (
    <FourEyes
      title="bo.price.pending"
      path="admin/price-changes"
      canApprove={can('price_tier:approve')}
      canExecute={can('price_tier:update')}
      onDone={() => {
        found.reload();
        onDone();
      }}
      // Un minimum de commande s'approuve sur la fiche produit, où ses valeurs sont lisibles.
      changes={(found.data ?? [])
        .filter((entry) => entry.change.action !== 'set_order_minimum')
        .map((entry) => ({
          ...entry,
          title: entry.change.code ?? t('bo.customers.prices'),
          details: [entry.change.action],
        }))}
    />
  );
}
