'use client';

import { useI18n } from '@fanours/i18n';
import {
  Button,
  Input,
  Select,
  StatusPill,
  Table,
  buttonClass,
  CostEstimatePanel,
  type CostCertainty,
  cardClass,
} from '@fanours/ui';
import { Check, ShoppingCart } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useCountries } from '@/lib/countries';
import { useSubmit } from '@/lib/forms';
import { pathFor } from '@/lib/locale';
import { mediaUrl } from '@/lib/media';
import { query, useDisplayCurrency, useFormats, useResource, useViewer } from '@/lib/shop';
import type { ImportEstimate, PriceQuote, Product, SalesMode, Tier } from '@/lib/shop-types';
import { FormError } from '../auth/parts';
import { CurrencySelect } from '../shop/currency-select';
import { BackLink } from '../shared/back-link';
import { PageTitle } from '../shared/page-title';

const REFERENCE = 'EUR';

function useSettled<T>(value: T, delay = 300): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

function Estimate({
  slug,
  variantId,
  channel,
  quantity,
}: {
  readonly slug: string;
  readonly variantId: string;
  readonly channel: SalesMode;
  readonly quantity: number | null;
}) {
  const { locale, t } = useI18n();
  const { money } = useFormats();
  const { options } = useCountries();
  const [country, setCountry] = useState('');
  const path =
    country && quantity
      ? `products/${slug}/import-estimate?${query({ locale, country, variantId, channel, currency: REFERENCE, quantity: String(quantity) })}`
      : null;
  const { data, code, loading } = useResource<ImportEstimate>(path);

  return (
    <section aria-labelledby="estimate-title" className="flex flex-col gap-3">
      <h2 id="estimate-title" className="m-0 text-xl">
        {t('import.title')}
      </h2>
      <Select
        emptyLabel={t('common.noOptions')}
        label={t('import.country.label')}
        placeholder={t('import.country.placeholder')}
        value={country}
        onChange={setCountry}
        options={options}
      />
      <div role="status" aria-busy={loading} className="flex flex-col gap-2 text-sm">
        {path === null ? null : code ? (
          <p className="m-0 text-error">
            {t(code === 'network' ? 'auth.error.network' : `error.${code}`)}
          </p>
        ) : !data ? (
          <p className="m-0 text-muted">{t('common.loading')}</p>
        ) : (
          <CostEstimatePanel
            certainty={data.certainty as CostCertainty}
            certaintyLabel={t(`import.certainty.${data.certainty as CostCertainty}`)}
            summary={t(`import.status.${data.status}`)}
            {...(data.status === 'confirmed'
              ? {
                  rows: data.components.map((part) => ({
                    label: t(`import.${part.type as 'duty' | 'vat' | 'flat_fee' | 'brokerage'}`),
                    value: money(part.amountMinor ?? 0, REFERENCE),
                  })),
                  total: {
                    label: t('import.total'),
                    value: money(data.totalMinor ?? 0, REFERENCE),
                  },
                }
              : {})}
            notes={[
              ...data.warnings,
              ...(data.documents.length > 0
                ? [`${t('import.documents')} : ${data.documents.join(', ')}`]
                : []),
            ]}
          />
        )}
      </div>
    </section>
  );
}

export function ProductPage({
  product,
  tiers,
}: {
  readonly product: Product;
  readonly tiers: readonly Tier[];
}) {
  const { locale, t } = useI18n();
  const { money } = useFormats();
  const viewer = useViewer();
  const [currency, setCurrency] = useDisplayCurrency();
  const slug = encodeURIComponent(product.slugs[locale] ?? '');

  const [variantId, setVariantId] = useState(product.variants[0]?.id ?? '');
  const variant = product.variants.find((found) => found.id === variantId) ?? product.variants[0];
  const [channel, setChannel] = useState<SalesMode>(
    product.salesModes.includes('wholesale') ? 'wholesale' : 'retail',
  );
  const moq = channel === 'retail' ? 1 : (variant?.moq ?? product.moq);
  const [typed, setTyped] = useState<string>();
  const text = typed ?? String(moq);
  const quantity = /^\d{1,6}$/.test(text) && Number(text) > 0 ? Number(text) : null;
  const settled = useSettled(quantity);

  const price = useResource<PriceQuote>(
    settled && variant
      ? `products/${slug}/price?${query({
          locale,
          variantId: variant.id,
          channel,
          currency: REFERENCE,
          quantity: String(settled),
          display: currency === REFERENCE ? undefined : currency,
        })}`
      : null,
  );
  const quote = settled === quantity && !price.loading ? price.data : undefined;

  const form = useSubmit();
  const [added, setAdded] = useState(false);
  useEffect(() => setAdded(false), [text, variantId, channel]);

  const add = form.submit(async () => {
    if (!variant || !quantity) return;
    setAdded(false);
    await api('cart/lines', {
      body: { variantId: variant.id, quantity, salesMode: channel },
      ...(viewer ? { csrf: viewer.csrfToken } : {}),
    });
    setAdded(true);
  });

  const available = variant?.inStock ?? false;
  const tierRows = (mode: SalesMode) =>
    tiers.filter(
      (tier) => tier.channel === mode && [null, variant?.id].includes(tier.variantId ?? null),
    );

  return (
    <div className="flex flex-col gap-10">
      <nav aria-label={t('nav.breadcrumb')}>
        <BackLink path="catalogue">{t('catalog.title')}</BackLink>
      </nav>

      <div className="grid gap-8 lg:grid-cols-[3fr_2fr] lg:grid-rows-[auto_1fr] lg:gap-x-10">
        <div className="flex min-w-0 flex-col gap-8">
          {product.media.some((media) => mediaUrl(media.storageKey)) && (
            <ul className="m-0 flex list-none gap-3 overflow-x-auto p-0">
              {product.media
                .filter((media) => mediaUrl(media.storageKey))
                .map((media) => (
                  <li key={media.storageKey} className="shrink-0">
                    <img
                      src={mediaUrl(media.storageKey)}
                      alt={media.alt || product.name}
                      width={320}
                      height={320}
                      className="size-64 rounded-2xl border border-line object-cover md:size-80"
                    />
                  </li>
                ))}
            </ul>
          )}
          <PageTitle title={product.name}>
            <p className="m-0 text-sm text-muted">{product.sku}</p>
            <div>
              <StatusPill
                tone={available ? 'success' : 'neutral'}
                label={t(
                  available ? 'product.availability.inStock' : 'product.availability.outOfStock',
                )}
              />
            </div>
          </PageTitle>
        </div>

        {/* Sur mobile, l'achat suit l'en-tête, avant la description et les tableaux. */}
        <div className="flex min-w-0 flex-col gap-8 lg:col-start-2 lg:row-span-2 lg:row-start-1">
          <form noValidate onSubmit={add} className={`${cardClass} flex flex-col gap-4 sm:p-6`}>
            {product.variants.length > 1 && (
              <Select
                emptyLabel={t('common.noOptions')}
                label={t('product.variant')}
                placeholder={t('product.variant.placeholder')}
                value={variant?.id ?? ''}
                onChange={setVariantId}
                options={product.variants.map((found) => ({
                  value: found.id,
                  label: Object.values(found.attributes).join(' · ') || found.sku,
                }))}
              />
            )}
            {product.salesModes.length > 1 && (
              <Select
                emptyLabel={t('common.noOptions')}
                label={t('catalog.filter.salesMode')}
                placeholder={t('catalog.filter.salesMode.placeholder')}
                value={channel}
                onChange={(next) => {
                  setChannel(next as SalesMode);
                  setTyped(undefined);
                }}
                options={product.salesModes.map((mode) => ({
                  value: mode,
                  label: t(`sales.${mode}`),
                }))}
              />
            )}
            <Input
              inputMode="numeric"
              maxLength={6}
              label={t('cart.quantity.label')}
              placeholder={t('product.quantity.placeholder', { qty: moq })}
              value={text}
              onChange={setTyped}
              hint={t('product.moq', { qty: moq })}
              {...(quantity === null ? { error: t('state.invalidQuantity.description') } : {})}
            />
            <CurrencySelect value={currency} onChange={setCurrency} />
            <div role="status" aria-busy={price.loading} className="flex flex-col gap-1">
              {price.code ? (
                <p className="m-0 text-sm text-error">
                  {t(price.code === 'network' ? 'auth.error.network' : `error.${price.code}`)}
                </p>
              ) : !quote ? (
                <p className="m-0 text-sm text-muted">{quantity ? t('common.loading') : ''}</p>
              ) : quote.allowed ? (
                <>
                  <p className="m-0 font-heading text-2xl font-bold tabular-nums">
                    {money(quote.totalAmountMinor!, quote.currency)}
                  </p>
                  <p className="m-0 text-sm text-muted">
                    {money(quote.unitAmountMinor!, quote.currency)} {t('product.price.unit')}
                  </p>
                  {quote.display && (
                    <p className="m-0 text-sm text-muted">
                      {t('money.indicative', {
                        amount: money(quote.display.totalMinor, quote.display.currency),
                      })}
                    </p>
                  )}
                  <p className="m-0 text-xs text-muted">{t('common.taxNote')}</p>
                </>
              ) : (
                <p className="m-0 text-sm text-error">
                  {t(`product.reason.${quote.reason as 'below_moq'}`, {
                    qty: quote.nextValidQuantity,
                  })}
                </p>
              )}
            </div>
            <FormError message={form.error} />
            <Button
              type="submit"
              fullWidth
              iconStart={<ShoppingCart className="size-4" />}
              disabled={form.pending || viewer === undefined || !available || !quote?.allowed}
              aria-busy={form.pending || undefined}
            >
              {t(available ? 'product.addToCart' : 'product.availability.outOfStock')}
            </Button>
            {added && (
              <div role="status" className="flex flex-col items-start gap-2">
                <p className="m-0 flex items-center gap-2 text-sm text-success">
                  <Check aria-hidden="true" className="size-4" />
                  {t('product.added')}
                </p>
                <Link href={pathFor(locale, 'panier')} className={buttonClass('secondary')}>
                  {t('product.viewCart')}
                </Link>
              </div>
            )}
          </form>

          {variant && (
            <Estimate slug={slug} variantId={variant.id} channel={channel} quantity={settled} />
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-8 lg:col-start-1">
          {product.description && (
            <p className="m-0 max-w-[65ch] whitespace-pre-line">{product.description}</p>
          )}

          {product.salesModes.map((mode) => {
            const rows = tierRows(mode);
            if (rows.length === 0) return null;
            return (
              <section key={mode} className="flex flex-col gap-3">
                <h2 className="m-0 text-xl">
                  {t('product.tiers.title')} · {t(`sales.${mode}`)}
                </h2>
                <Table
                  caption={t('product.tiers.caption', { currency: REFERENCE })}
                  rows={rows}
                  getRowKey={(tier) => `${tier.variantId}-${tier.minQty}`}
                  columns={[
                    {
                      key: 'quantity',
                      header: t('product.tiers.quantity'),
                      render: (tier) =>
                        tier.maxQty === null
                          ? `${tier.minQty}+`
                          : `${tier.minQty} - ${tier.maxQty}`,
                    },
                    {
                      key: 'price',
                      header: t('product.tiers.unitPrice'),
                      align: 'end',
                      render: (tier) => money(tier.unitAmountMinor, REFERENCE),
                    },
                  ]}
                />
              </section>
            );
          })}

          <dl className="m-0 grid gap-4 sm:grid-cols-3">
            {/* 0 : délai non renseigné. */}
            {product.prepDelayDays.max > 0 && (
              <div>
                <dt className="text-sm text-muted">{t('product.preparation.title')}</dt>
                <dd className="m-0">
                  {t('product.preparation.body', {
                    min: product.prepDelayDays.min,
                    max: product.prepDelayDays.max,
                  })}
                </dd>
              </div>
            )}
            <div>
              <dt className="text-sm text-muted">{t('product.weight.title')}</dt>
              <dd className="m-0 tabular-nums">
                {product.grossWeightG} g · {product.dimensionsMm.length} ×{' '}
                {product.dimensionsMm.width} × {product.dimensionsMm.height} mm
              </dd>
            </div>
            <div>
              <dt className="text-sm text-muted">{t('product.origin.title')}</dt>
              <dd className="m-0">
                {new Intl.DisplayNames(locale, { type: 'region' }).of(product.originCountry)}
              </dd>
            </div>
          </dl>
        </div>
      </div>

      {product.related.length > 0 && (
        <section aria-labelledby="related-title" className="flex flex-col gap-3">
          <h2 id="related-title" className="m-0 text-xl">
            {t('product.related')}
          </h2>
          <ul className="m-0 flex list-none flex-wrap gap-3 p-0">
            {product.related.map((related) => (
              <li key={related.slug}>
                <Link
                  href={pathFor(locale, `produits/${encodeURIComponent(related.slug)}`)}
                  className={buttonClass('secondary')}
                >
                  {related.name}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
