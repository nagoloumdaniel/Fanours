'use client';

import { useI18n } from '@fanours/i18n';
import { Button, Input, buttonClass } from '@fanours/ui';
import { ShoppingCart, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useSubmit } from '@/lib/forms';
import { pathFor } from '@/lib/locale';
import { query, useDisplayCurrency, useFormats, useResource, useViewer } from '@/lib/shop';
import type { Cart, CartLine } from '@/lib/shop-types';
import { FormError } from '../auth/parts';
import { CurrencySelect } from '../shop/currency-select';
import { Failed, Loading } from '../shop/states';
import { LinkState } from './link-state';

/** Quantité d'une ligne : appliquée après une courte pause, sans bouton. */
function Quantity({
  line,
  disabled,
  onChange,
}: {
  readonly line: CartLine;
  readonly disabled: boolean;
  readonly onChange: (quantity: number) => void;
}) {
  const { t } = useI18n();
  const [text, setText] = useState(String(line.quantity));
  useEffect(() => setText(String(line.quantity)), [line.quantity]);
  const quantity = /^\d{1,6}$/.test(text) && Number(text) > 0 ? Number(text) : null;
  useEffect(() => {
    if (quantity === null || quantity === line.quantity || disabled) return;
    const timer = setTimeout(() => onChange(quantity), 600);
    return () => clearTimeout(timer);
  }, [quantity, line.quantity, disabled, onChange]);
  return (
    <div className="w-32">
      <Input
        inputMode="numeric"
        maxLength={6}
        label={t('cart.quantity.label')}
        placeholder={t('product.quantity.placeholder', { qty: line.moq })}
        value={text}
        onChange={setText}
        {...(quantity === null ? { error: t('state.invalidQuantity.title') } : {})}
      />
    </div>
  );
}

export function CartPage() {
  const { locale, t } = useI18n();
  const { money } = useFormats();
  const viewer = useViewer();
  const [currency, setCurrency] = useDisplayCurrency();
  const search = query({ locale, display: currency === 'EUR' ? undefined : currency });
  const cart = useResource<Cart>(`cart?${search}`);
  const form = useSubmit();

  const change = (lineId: string, quantity: number | null) =>
    form.submit(async () => {
      const csrf = viewer ? { csrf: viewer.csrfToken } : {};
      const next = await api<Cart>(
        `cart/lines/${lineId}?${search}`,
        quantity === null
          ? { method: 'DELETE', ...csrf }
          : { method: 'PATCH', body: { quantity }, ...csrf },
      );
      cart.set(next);
    })();

  const heading = <h1 className="m-0 text-3xl">{t('cart.title')}</h1>;
  const data = cart.data;
  if (cart.code) {
    return (
      <div className="flex flex-col gap-6">
        {heading}
        <Failed code={cart.code} onRetry={cart.reload} />
      </div>
    );
  }
  if (!data || viewer === undefined) {
    return (
      <div className="flex flex-col gap-6">
        {heading}
        <Loading />
      </div>
    );
  }
  if (data.lines.length === 0) {
    return (
      <div className="flex flex-col gap-6">
        {heading}
        <LinkState
          variant="empty"
          headingLevel="h2"
          title={t('cart.empty.title')}
          description={t('cart.empty.description')}
          icon={<ShoppingCart className="size-6" />}
          href={pathFor(locale, 'catalogue')}
          label={t('cart.empty.action')}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {heading}
      {data.notices.map((notice) => (
        <p key={notice} role="status" className="m-0 rounded-md bg-surface-secondary px-3 py-2">
          {t(`cart.notice.${notice}`)}
        </p>
      ))}
      <FormError message={form.error} />
      <div className="grid items-start gap-8 lg:grid-cols-[1fr_20rem]">
        <ul className="m-0 flex list-none flex-col gap-4 p-0">
          {data.lines.map((line) => (
            <li
              key={line.id}
              className="flex min-w-0 flex-col gap-3 rounded-2xl border border-line bg-surface p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="m-0 text-base break-words">
                    <Link
                      href={pathFor(locale, `produits/${encodeURIComponent(line.slug)}`)}
                      className="text-ink underline"
                    >
                      {line.name}
                    </Link>
                  </h2>
                  <p className="m-0 text-xs text-muted">{line.sku}</p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  iconStart={<Trash2 className="size-4" />}
                  disabled={form.pending}
                  onClick={() => change(line.id, null)}
                  aria-label={t('cart.remove.named', { name: line.name })}
                >
                  {t('cart.remove')}
                </Button>
              </div>
              <div className="flex flex-wrap items-end justify-between gap-3">
                <Quantity
                  line={line}
                  disabled={form.pending}
                  onChange={(quantity) => change(line.id, quantity)}
                />
                <div className="text-right tabular-nums">
                  {line.totalAmountMinor !== null && (
                    <>
                      <p className="m-0 font-heading text-lg font-bold">
                        {money(line.totalAmountMinor, data.currency)}
                      </p>
                      <p className="m-0 text-xs text-muted">
                        {money(line.unitAmountMinor!, data.currency)} {t('product.price.unit')}
                      </p>
                    </>
                  )}
                </div>
              </div>
              {line.issue && (
                <p role="alert" className="m-0 text-sm text-error">
                  {t(`cart.issue.${line.issue as 'unavailable'}`, {
                    qty: line.moq,
                    multiple: line.orderMultiple,
                  })}
                </p>
              )}
              {line.priceChanged && <p className="m-0 text-sm">{t('cart.priceChanged')}</p>}
            </li>
          ))}
        </ul>

        <aside className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-4 sm:p-6">
          <CurrencySelect value={currency} onChange={setCurrency} />
          <dl className="m-0">
            <div className="flex flex-wrap justify-between gap-x-4">
              <dt className="font-semibold">{t('cart.subtotal')}</dt>
              <dd className="m-0 font-heading text-xl font-bold tabular-nums">
                {money(data.subtotalMinor, data.currency)}
              </dd>
            </div>
          </dl>
          {data.display && (
            <p className="m-0 text-sm text-muted">
              {t('money.indicative', {
                amount: money(data.display.subtotalMinor, data.display.currency),
              })}
            </p>
          )}
          <p className="m-0 text-sm text-muted">{t('common.taxNote')}</p>
          {data.checkoutReady ? (
            <Link
              href={pathFor(locale, 'checkout')}
              className={buttonClass('primary', 'lg', 'w-full')}
            >
              {t('cart.checkout')}
            </Link>
          ) : (
            <p className="m-0 text-sm text-error">{t('cart.fix')}</p>
          )}
        </aside>
      </div>
    </div>
  );
}
