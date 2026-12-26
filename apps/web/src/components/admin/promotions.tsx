'use client';

import { useI18n } from '@fanours/i18n';
import { Button, Checkbox, Input, Select, StatusPill, Table } from '@fanours/ui';
import { useState } from 'react';
import { api } from '@/lib/api';
import { DISPLAY_CURRENCIES, query, useFormats, useResource } from '@/lib/shop';
import { Failed } from '../shop/states';
import { ConfirmAction, Empty, PageTitle, Section } from './common';
import { useStaff } from './context';
import { PriceApprovals } from './customers';
import { Feedback, useSave } from './form';
import { toMinor, fromMinor } from './money';

interface Coupon {
  readonly id: string;
  readonly code: string;
  readonly kind: 'percent' | 'fixed';
  readonly percentBps: number | null;
  readonly amount: string | null;
  readonly currency: string | null;
  readonly minAmount: string | null;
  readonly startsAt: string | null;
  readonly endsAt: string | null;
  readonly maxRedemptions: number | null;
  readonly redeemedCount: number;
  readonly isActive: boolean;
  readonly revision: number;
}

export function PromotionsPage() {
  const { t } = useI18n();
  const { money } = useFormats();
  const { can, csrfToken } = useStaff();
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<Coupon>();
  const found = useResource<{ items: Coupon[] }>(
    `admin/coupons?${query({ search: search.trim(), limit: '100' })}`,
  );
  const [version, setVersion] = useState(0);
  const value = (row: Coupon) =>
    row.kind === 'percent'
      ? `${(row.percentBps ?? 0) / 100} %`
      : money(toMinor(row.amount ?? '0', row.currency!), row.currency!);

  return (
    <div className="flex flex-col gap-8">
      <PageTitle title={t('bo.nav.promotions')} />
      <Input
        type="search"
        maxLength={32}
        label={t('admin.filter.search')}
        placeholder={t('bo.promo.code.placeholder')}
        value={search}
        onChange={setSearch}
      />
      {found.code ? (
        <Failed code={found.code} onRetry={found.reload} />
      ) : (
        <Table
          caption={t('bo.nav.promotions')}
          loading={!found.data}
          rows={found.data?.items ?? []}
          getRowKey={(row) => row.id}
          empty={<Empty />}
          columns={[
            { key: 'code', header: t('bo.promo.code'), render: (row) => row.code },
            { key: 'value', header: t('bo.promo.value'), render: value },
            {
              key: 'used',
              header: t('bo.promo.used'),
              align: 'end',
              render: (row) => `${row.redeemedCount} / ${row.maxRedemptions ?? '∞'}`,
            },
            {
              key: 'status',
              header: t('bo.col.status'),
              render: (row) => (
                <StatusPill
                  tone={row.isActive ? 'success' : 'error'}
                  label={t(row.isActive ? 'bo.promo.active' : 'bo.promo.inactive')}
                />
              ),
            },
            {
              key: 'actions',
              header: t('bo.col.action'),
              render: (row) =>
                can('price_tier:update') && (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setEditing(row)}
                      aria-label={t('bo.promo.edit', { code: row.code })}
                    >
                      {t('bo.promo.edit', { code: row.code })}
                    </Button>
                    {row.isActive && (
                      <ConfirmAction
                        label={t('bo.promo.disable')}
                        description={row.code}
                        onConfirm={async () => {
                          await api(`admin/coupons/${row.id}/disable`, {
                            body: {},
                            csrf: csrfToken,
                          });
                          found.reload();
                        }}
                      />
                    )}
                  </div>
                ),
            },
          ]}
        />
      )}
      {can('price_tier:create') && (
        <CouponForm
          key={editing?.id ?? 'new'}
          coupon={editing}
          onDone={() => {
            setEditing(undefined);
            setVersion((n) => n + 1);
          }}
        />
      )}
      <PriceApprovals key={version} onDone={found.reload} />
    </div>
  );
}

function CouponForm({
  coupon,
  onDone,
}: {
  readonly coupon: Coupon | undefined;
  readonly onDone: () => void;
}) {
  const { t } = useI18n();
  const { csrfToken } = useStaff();
  const [code, setCode] = useState(coupon?.code ?? '');
  const [kind, setKind] = useState(coupon?.kind ?? 'percent');
  const [currency, setCurrency] = useState(coupon?.currency ?? 'EUR');
  const [value, setValue] = useState(
    coupon ? String(coupon.percentBps ? coupon.percentBps / 100 : (coupon.amount ?? '')) : '',
  );
  const [minimum, setMinimum] = useState(
    coupon?.minAmount ? fromMinor(toMinor(coupon.minAmount, currency), currency) : '',
  );
  const [max, setMax] = useState(String(coupon?.maxRedemptions ?? ''));
  const [active, setActive] = useState(coupon?.isActive ?? true);
  const form = useSave();
  const title = coupon ? t('bo.promo.edit', { code: coupon.code }) : t('bo.promo.new');

  return (
    <Section title={title}>
      <form
        noValidate
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={form.submit(async () => {
          const percent = kind === 'percent';
          const fields = {
            code: code.trim(),
            kind,
            percentBps: percent ? Math.round(Number(value.replace(',', '.')) * 100) : null,
            amountMinor: percent ? null : toMinor(value, currency),
            currency: percent && !minimum ? null : currency,
            minAmountMinor: minimum ? toMinor(minimum, currency) : null,
            startsAt: coupon?.startsAt ?? null,
            endsAt: coupon?.endsAt ?? null,
            maxRedemptions: max ? Number(max) : null,
          };
          await api('admin/price-changes', {
            body: coupon
              ? {
                  action: 'update_coupon',
                  couponId: coupon.id,
                  expectedRevision: coupon.revision,
                  isActive: active,
                  ...fields,
                }
              : { action: 'create_coupon', ...fields },
            csrf: csrfToken,
          });
          onDone();
        })}
      >
        <Input
          maxLength={32}
          label={t('bo.promo.code')}
          placeholder={t('bo.promo.code.placeholder')}
          value={code}
          onChange={setCode}
        />
        <Select
          emptyLabel={t('common.noOptions')}
          label={t('bo.promo.kind')}
          placeholder={t('admin.rules.field.choose')}
          value={kind}
          onChange={(next) => setKind(next as Coupon['kind'])}
          options={(['percent', 'fixed'] as const).map((option) => ({
            value: option,
            label: t(`bo.promo.kind.${option}`),
          }))}
        />
        <Input
          inputMode="decimal"
          label={t('bo.promo.value')}
          placeholder={t('bo.promo.value.placeholder')}
          value={value}
          onChange={setValue}
        />
        <Select
          emptyLabel={t('common.noOptions')}
          label={t('bo.promo.currency')}
          placeholder={t('admin.rules.field.choose')}
          value={currency}
          onChange={setCurrency}
          options={DISPLAY_CURRENCIES.map((option) => ({ value: option, label: option }))}
        />
        <Input
          inputMode="decimal"
          label={t('bo.promo.minimum')}
          placeholder={t('bo.promo.minimum.placeholder')}
          value={minimum}
          onChange={setMinimum}
        />
        <Input
          inputMode="numeric"
          label={t('bo.promo.max')}
          placeholder={t('bo.promo.max.placeholder')}
          value={max}
          onChange={setMax}
        />
        {coupon && <Checkbox label={t('bo.promo.active')} checked={active} onChange={setActive} />}
        <div className="flex flex-col gap-2 sm:col-span-2">
          <Button type="submit" className="self-start" disabled={form.pending || !value}>
            {t('bo.promo.request')}
          </Button>
          <Feedback error={form.error} />
        </div>
      </form>
    </Section>
  );
}
