'use client';

import { useI18n } from '@fanours/i18n';
import { Button, Checkbox, Input, Select, StatusPill, Textarea } from '@fanours/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { mediaUrl } from '@/lib/media';
import { useCountries } from '@/lib/countries';
import { pathFor } from '@/lib/locale';
import { DISPLAY_CURRENCIES, useFormats, useResource } from '@/lib/shop';
import { Failed, Loading } from '../shop/states';
import { statusTone, type ProductStatus } from './catalog';
import { ConfirmAction, FourEyes, PageTitle, type PendingChange } from './common';
import { useStaff } from './context';
import { Feedback, ImageField, useSave } from './form';
import { Section } from './order-detail';

const LANGUAGES = [
  { value: 'fr-FR', label: 'Français' },
  { value: 'en', label: 'English' },
  { value: 'zh-CN', label: '简体中文' },
] as const;
type Language = (typeof LANGUAGES)[number]['value'];
type Channel = 'wholesale' | 'retail';

export interface Translation {
  readonly locale: Language;
  readonly name: string;
  readonly slug: string;
  readonly shortDesc: string;
  readonly description: string;
  readonly seoTitle: string | null;
  readonly seoDesc: string | null;
}

interface Product {
  readonly id: string;
  readonly sku: string;
  readonly status: ProductStatus;
  readonly transitions: readonly ProductStatus[];
  readonly salesModes: readonly Channel[];
  readonly moq: number;
  readonly orderMultiple: number;
  readonly categoryId: string | null;
  readonly isFeatured: boolean;
  readonly originCountry: string;
  readonly hsCode: string | null;
  readonly netWeightG: number;
  readonly grossWeightG: number;
  readonly lengthMm: number;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly translations: readonly Translation[];
  readonly variants: readonly { id: string; sku: string; isActive: boolean }[];
  readonly media: readonly { id: string; storageKey: string }[];
  readonly tiers: readonly {
    channel: Channel;
    currency: string;
    minQty: number;
    maxQty: number | null;
    unitAmountMinor: number;
  }[];
}

export interface CategoryRow {
  readonly id: string;
  readonly parentId: string | null;
  readonly position: number;
  readonly imageKey: string | null;
  readonly isActive: boolean;
  readonly translations: readonly {
    locale: Language;
    name: string;
    slug: string;
    description: string;
  }[];
}

export const categoryName = (row: CategoryRow, locale: string) =>
  (row.translations.find((t) => t.locale === locale) ?? row.translations[0])?.name ?? row.id;

export { LANGUAGES, type Language };

const NUMBERS = [
  ['moq', 'bo.product.moq', '10'],
  ['orderMultiple', 'bo.product.multiple', '5'],
  ['netWeightG', 'bo.product.netWeight', '250'],
  ['grossWeightG', 'bo.product.grossWeight', '300'],
  ['lengthMm', 'bo.product.length', '120'],
  ['widthMm', 'bo.product.width', '90'],
  ['heightMm', 'bo.product.height', '80'],
] as const;

export function NewProductPage() {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={t('bo.product.new')} />
      <GeneralForm />
    </div>
  );
}

export function ProductEditorPage({ id }: { readonly id: string }) {
  const { locale, t } = useI18n();
  const { can, csrfToken } = useStaff();
  const found = useResource<Product>(`admin/products/${id}`);
  const data = found.data;
  const publish = useSave({ conflict: 'bo.product.publishHint' });
  const pending = useResource<PendingRequest[]>(
    can('price_tier:read') ? 'admin/price-changes' : null,
  );

  if (found.code) return <Failed code={found.code} onRetry={found.reload} />;
  if (!data) return <Loading />;
  const name = data.translations.find((row) => row.locale === locale)?.name ?? data.sku;

  return (
    <div className="flex flex-col gap-6">
      <Link href={pathFor(locale, 'admin/catalogue')} className="text-sm text-link">
        {t('bo.nav.products')}
      </Link>
      <PageTitle title={name}>
        <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
          <StatusPill
            tone={statusTone(data.status)}
            label={t(`bo.product.status.${data.status}`)}
          />
          <span>{data.sku}</span>
        </div>
      </PageTitle>

      {can('product:update') && (
        <Section title={t('bo.product.publication')}>
          <p className="m-0 text-sm text-muted">{t('bo.product.publishHint')}</p>
          <div className="flex flex-wrap gap-2">
            {data.transitions.map((status) => (
              <Button
                key={status}
                variant={status === 'published' ? 'primary' : 'secondary'}
                size="sm"
                loading={publish.pending}
                onClick={() =>
                  publish.submit(async () => {
                    await api(`admin/products/${id}/status`, {
                      body: { status },
                      csrf: csrfToken,
                    });
                    found.reload();
                  })()
                }
              >
                {t(`bo.product.to.${status}`)}
              </Button>
            ))}
          </div>
          <Feedback error={publish.error} saved={publish.saved} />
        </Section>
      )}

      <GeneralForm
        key={data.id}
        product={data}
        minimumPending={pending.data?.some(
          (row) => row.change.productId === id && row.change.action === 'set_order_minimum',
        )}
        onSaved={() => {
          found.reload();
          pending.reload();
        }}
      />
      <Translations product={data} onSaved={found.reload} />
      <Variants product={data} onSaved={found.reload} />
      <Images product={data} onSaved={found.reload} />
      <Prices
        product={data}
        pending={pending.data ?? []}
        reloadPending={pending.reload}
        onSaved={found.reload}
      />
    </div>
  );
}

interface Part {
  readonly product: Product;
  readonly onSaved: () => void;
}

function GeneralForm({
  product,
  onSaved,
  minimumPending,
}: {
  readonly product?: Product;
  readonly onSaved?: () => void;
  readonly minimumPending?: boolean | undefined;
}) {
  const { locale, t } = useI18n();
  const router = useRouter();
  const { can, csrfToken } = useStaff();
  const { options: countries } = useCountries();
  const categories = useResource<CategoryRow[]>('admin/categories');
  const form = useSave();
  const initial = {
    sku: product?.sku ?? '',
    categoryId: product?.categoryId ?? '',
    originCountry: product?.originCountry ?? '',
    hsCode: product?.hsCode ?? '',
    ...(Object.fromEntries(
      NUMBERS.map(([key]) => [key, product ? String(product[key]) : '']),
    ) as Record<(typeof NUMBERS)[number][0], string>),
  };
  const [values, setValues] = useState(initial);
  const [modes, setModes] = useState<readonly Channel[]>(product?.salesModes ?? ['wholesale']);
  const [featured, setFeatured] = useState(product?.isFeatured ?? false);
  const set = (key: keyof typeof initial) => (value: string) =>
    setValues((current) => ({ ...current, [key]: value }));
  const editable = can(product ? 'product:update' : 'product:create');

  const payload = () => {
    const all: Record<string, unknown> = {
      sku: values.sku.trim(),
      categoryId: values.categoryId || null,
      originCountry: values.originCountry,
      hsCode: values.hsCode.trim() || null,
      salesModes: modes,
      isFeatured: featured,
      ...Object.fromEntries(NUMBERS.map(([key]) => [key, Number(values[key])])),
    };
    if (!product) return all;
    // Seuls les champs modifiés partent : certains demandent un droit à part.
    const before = product as unknown as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(all).filter(
        ([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key]),
      ),
    );
  };

  const save = form.submit(async () => {
    if (product) {
      const { moq, orderMultiple, salesModes, ...rest } = payload();
      await api(`admin/products/${product.id}`, {
        method: 'PATCH',
        body: rest,
        csrf: csrfToken,
      });
      // Minimum et canaux partent en demande : une seconde personne les approuve.
      if (moq !== undefined || orderMultiple !== undefined || salesModes !== undefined) {
        await api('admin/price-changes', {
          body: {
            action: 'set_order_minimum',
            productId: product.id,
            variantId: null,
            moq: moq ?? product.moq,
            orderMultiple: orderMultiple ?? product.orderMultiple,
            salesModes,
          },
          csrf: csrfToken,
        });
        // La fiche montre toujours la valeur en vigueur.
        setValues((current) => ({
          ...current,
          moq: String(product.moq),
          orderMultiple: String(product.orderMultiple),
        }));
        setModes(product.salesModes);
      }
      onSaved?.();
      return;
    }
    const created = await api<{ id: string }>('admin/products', {
      body: payload(),
      csrf: csrfToken,
    });
    router.push(pathFor(locale, `admin/catalogue/${created.id}`));
  });

  return (
    <Section title={t('bo.product.general')}>
      <form onSubmit={save} className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <Input
            label={t('bo.product.sku')}
            placeholder={t('bo.product.skuPlaceholder')}
            value={values.sku}
            onChange={set('sku')}
            required
          />
          <Select
            emptyLabel={t('common.noOptions')}
            label={t('bo.product.category')}
            placeholder={t('bo.product.noCategory')}
            value={values.categoryId}
            onChange={set('categoryId')}
            options={[
              { value: '', label: t('bo.product.noCategory') },
              ...(categories.data ?? []).map((row) => ({
                value: row.id,
                label: categoryName(row, locale),
              })),
            ]}
          />
          <Select
            emptyLabel={t('common.noOptions')}
            label={t('bo.product.origin')}
            placeholder={t('bo.product.origin')}
            value={values.originCountry}
            onChange={set('originCountry')}
            options={countries}
          />
          {NUMBERS.map(([key, label, example]) => (
            <Input
              key={key}
              label={t(label)}
              placeholder={example}
              inputMode="numeric"
              value={values[key]}
              onChange={set(key)}
              required
            />
          ))}
          <Input
            label={t('bo.product.hsCode')}
            placeholder="691110"
            inputMode="numeric"
            value={values.hsCode}
            onChange={set('hsCode')}
          />
        </div>
        {product && (
          <p role="status" className="m-0 text-sm text-muted">
            {t(minimumPending ? 'bo.product.minimumPending' : 'bo.product.minimumHint')}
          </p>
        )}
        <div className="flex flex-wrap gap-4">
          {(['wholesale', 'retail'] as const).map((mode) => (
            <Checkbox
              key={mode}
              id={`mode-${mode}`}
              label={t(`bo.product.${mode}`)}
              checked={modes.includes(mode)}
              onChange={(checked) =>
                setModes(checked ? [...modes, mode] : modes.filter((m) => m !== mode))
              }
            />
          ))}
          <Checkbox
            id="featured"
            label={t('bo.product.featured')}
            checked={featured}
            onChange={setFeatured}
          />
        </div>
        {editable && (
          <div>
            <Button type="submit" variant="primary" loading={form.pending}>
              {t(product ? 'bo.product.save' : 'bo.product.create')}
            </Button>
          </div>
        )}
        <Feedback error={form.error} saved={form.saved} />
      </form>
    </Section>
  );
}

function Translations({ product, onSaved }: Part) {
  const { locale, t } = useI18n();
  const [language, setLanguage] = useState<Language>(locale);
  return (
    <Section title={t('bo.product.translations')}>
      <div className="max-w-xs">
        <Select
          emptyLabel={t('common.noOptions')}
          label={t('bo.product.language')}
          placeholder={t('bo.product.language')}
          value={language}
          onChange={(value) => setLanguage(value as Language)}
          options={LANGUAGES}
        />
      </div>
      <TranslationForm key={language} language={language} product={product} onSaved={onSaved} />
    </Section>
  );
}

function TranslationForm({ language, product, onSaved }: Part & { readonly language: Language }) {
  const { t } = useI18n();
  const { can, csrfToken } = useStaff();
  const form = useSave();
  const saved = product.translations.find((row) => row.locale === language);
  const [values, setValues] = useState({
    name: saved?.name ?? '',
    slug: saved?.slug ?? '',
    shortDesc: saved?.shortDesc ?? '',
    description: saved?.description ?? '',
    seoTitle: saved?.seoTitle ?? '',
    seoDesc: saved?.seoDesc ?? '',
  });
  const set = (key: keyof typeof values) => (value: string) =>
    setValues((current) => ({ ...current, [key]: value }));

  const save = form.submit(async () => {
    await api(`admin/products/${product.id}/translations/${language}`, {
      method: 'PUT',
      body: {
        ...values,
        seoTitle: values.seoTitle.trim() || null,
        seoDesc: values.seoDesc.trim() || null,
      },
      csrf: csrfToken,
    });
    onSaved();
  });

  return (
    <form onSubmit={save} lang={language} className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Input
          label={t('bo.product.name')}
          placeholder={t('bo.product.namePlaceholder')}
          value={values.name}
          onChange={set('name')}
          maxLength={160}
          required
        />
        <Input
          label={t('bo.product.slug')}
          placeholder={t('bo.product.slugPlaceholder')}
          value={values.slug}
          onChange={set('slug')}
          maxLength={120}
          required
        />
      </div>
      <Input
        label={t('bo.product.shortDesc')}
        placeholder={t('bo.product.textPlaceholder')}
        value={values.shortDesc}
        onChange={set('shortDesc')}
        maxLength={300}
      />
      <Textarea
        label={t('bo.product.description')}
        placeholder={t('bo.product.textPlaceholder')}
        value={values.description}
        onChange={set('description')}
        maxLength={4000}
      />
      <Input
        label={t('bo.product.seoTitle')}
        placeholder={t('bo.product.namePlaceholder')}
        value={values.seoTitle}
        onChange={set('seoTitle')}
        maxLength={70}
      />
      <Input
        label={t('bo.product.seoDesc')}
        placeholder={t('bo.product.textPlaceholder')}
        value={values.seoDesc}
        onChange={set('seoDesc')}
        maxLength={170}
      />
      {can('product:update') && (
        <div>
          <Button type="submit" variant="secondary" loading={form.pending}>
            {t('bo.product.saveTexts')}
          </Button>
        </div>
      )}
      <Feedback error={form.error} saved={form.saved} />
    </form>
  );
}

function Variants({ product, onSaved }: Part) {
  const { t } = useI18n();
  const { can, csrfToken } = useStaff();
  const form = useSave();
  const [sku, setSku] = useState('');

  const add = form.submit(async () => {
    await api(`admin/products/${product.id}/variants`, { body: { sku }, csrf: csrfToken });
    setSku('');
    onSaved();
  });

  return (
    <Section title={t('bo.product.variants')}>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {product.variants.map((variant) => (
          <li key={variant.id} className="flex flex-wrap items-center gap-3">
            <span className="font-medium break-all">{variant.sku}</span>
            <StatusPill
              tone={variant.isActive ? 'success' : 'neutral'}
              label={t(variant.isActive ? 'bo.product.active' : 'bo.product.inactive')}
            />
            {can('product:update') && (
              <ConfirmAction
                label={t(variant.isActive ? 'bo.product.disable' : 'bo.product.enable')}
                description={variant.sku}
                onConfirm={async () => {
                  await api(`admin/products/${product.id}/variants/${variant.id}`, {
                    method: 'PATCH',
                    body: { isActive: !variant.isActive },
                    csrf: csrfToken,
                  });
                  onSaved();
                }}
              />
            )}
          </li>
        ))}
      </ul>
      {can('product:create') && (
        <form onSubmit={add} className="flex flex-wrap items-end gap-3">
          <Input
            label={t('bo.product.variantSku')}
            placeholder={t('bo.product.skuPlaceholder')}
            value={sku}
            onChange={setSku}
          />
          <Button type="submit" variant="secondary" disabled={!sku} loading={form.pending}>
            {t('bo.product.addVariant')}
          </Button>
        </form>
      )}
      <Feedback error={form.error} />
    </Section>
  );
}

function Images({ product, onSaved }: Part) {
  const { t } = useI18n();
  const { can, csrfToken } = useStaff();
  const form = useSave();
  const add = (storageKey: string) =>
    form.submit(async () => {
      await api(`admin/products/${product.id}/media`, {
        body: { storageKey, position: product.media.length, alt: {} },
        csrf: csrfToken,
      });
      onSaved();
    })();

  return (
    <Section title={t('bo.product.images')}>
      <ul className="m-0 flex list-none flex-wrap gap-3 p-0">
        {product.media.map((media) => (
          <li key={media.id} className="flex flex-col gap-2">
            <img
              src={mediaUrl(media.storageKey)}
              alt={t('bo.image.alt')}
              width={160}
              height={160}
              className="size-40 rounded-2xl border border-line object-cover"
            />
            {can('product:update') && (
              <ConfirmAction
                label={t('bo.product.removeImage')}
                onConfirm={async () => {
                  await api(`admin/products/${product.id}/media/${media.id}`, {
                    method: 'DELETE',
                    csrf: csrfToken,
                  });
                  onSaved();
                }}
              />
            )}
          </li>
        ))}
      </ul>
      {can('product:update') && <ImageField value={null} onChange={add} />}
      <Feedback error={form.error} />
    </Section>
  );
}

const decimals = (currency: string) =>
  new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
    .maximumFractionDigits ?? 2;

const toMinor = (value: string, currency: string) =>
  Math.round(Number(value.replace(',', '.')) * 10 ** decimals(currency));

interface PriceChange {
  readonly action: string;
  readonly productId?: string;
  readonly channel?: Channel;
  readonly currency?: string;
  readonly tiers?: readonly { minQty: number; unitAmountMinor: number }[];
  readonly variantId?: string | null;
  readonly moq?: number | null;
  readonly orderMultiple?: number | null;
  readonly salesModes?: readonly Channel[];
}

interface PendingRequest {
  readonly id: string;
  readonly status: string;
  readonly requestedBy: string;
  readonly change: PriceChange;
}

function Prices({
  product,
  onSaved,
  pending,
  reloadPending,
}: Part & {
  readonly pending: readonly PendingRequest[];
  readonly reloadPending: () => void;
}) {
  const { t } = useI18n();
  const { money } = useFormats();
  const { can } = useStaff();
  const readable = can('price_tier:read');
  const variantSku = (id: string | null | undefined) =>
    product.variants.find((variant) => variant.id === id)?.sku ?? product.sku;
  const value = (n: number | null | undefined) => n ?? '—';
  const mine: PendingChange[] = pending
    .filter(
      (row) =>
        row.change.productId === product.id &&
        (row.change.tiers || row.change.action === 'set_order_minimum'),
    )
    .map((row) => ({
      id: row.id,
      status: row.status,
      requestedBy: row.requestedBy,
      ...(row.change.tiers
        ? {
            title: `${t(`bo.product.${row.change.channel!}`)} · ${row.change.currency!}`,
            details: row.change.tiers.map(
              (tier) => `≥ ${tier.minQty} : ${money(tier.unitAmountMinor, row.change.currency!)}`,
            ),
          }
        : {
            title: `${t('bo.product.moq')} · ${variantSku(row.change.variantId)}`,
            details: [
              `${t('bo.product.moq')} : ${value(row.change.moq)}`,
              `${t('bo.product.multiple')} : ${value(row.change.orderMultiple)}`,
              ...(row.change.salesModes?.map((mode) => t(`bo.product.${mode}`)) ?? []),
            ],
          }),
    }));

  return (
    <Section title={t('bo.product.prices')}>
      {product.tiers.length === 0 ? (
        <p className="m-0 text-sm text-muted">{t('bo.product.noPrice')}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm tabular-nums">
          {product.tiers.map((tier) => (
            <li key={`${tier.channel}-${tier.currency}-${tier.minQty}`}>
              {t(`bo.product.${tier.channel}`)} · ≥ {tier.minQty} :{' '}
              {money(tier.unitAmountMinor, tier.currency)}
            </li>
          ))}
        </ul>
      )}
      {can('price_tier:create') && <PriceForm product={product} onSaved={reloadPending} />}
      {readable && (
        <FourEyes
          title="bo.product.priceApprovals"
          changes={mine}
          path="admin/price-changes"
          canApprove={can('price_tier:approve')}
          canExecute={can('price_tier:update')}
          onDone={() => {
            reloadPending();
            onSaved();
          }}
        />
      )}
    </Section>
  );
}

function PriceForm({ product, onSaved }: Part) {
  const { t } = useI18n();
  const { csrfToken } = useStaff();
  const form = useSave();
  const [channel, setChannel] = useState<Channel>(product.salesModes[0] ?? 'wholesale');
  const [currency, setCurrency] = useState('EUR');
  const [rows, setRows] = useState([{ minQty: String(product.moq), price: '' }]);
  const edit = (index: number, key: 'minQty' | 'price') => (value: string) =>
    setRows(rows.map((row, i) => (i === index ? { ...row, [key]: value } : row)));

  const request = form.submit(async () => {
    const tiers = rows.map((row, i) => ({
      minQty: Number(row.minQty),
      // Chaque palier s'arrête juste avant le suivant.
      maxQty: rows[i + 1] ? Number(rows[i + 1]!.minQty) - 1 : null,
      unitAmountMinor: toMinor(row.price, currency),
    }));
    await api('admin/price-changes', {
      body: {
        action: 'replace_tiers',
        productId: product.id,
        variantId: null,
        channel,
        currency,
        tiers,
      },
      csrf: csrfToken,
    });
    onSaved();
  });

  const select = (
    label: string,
    value: string,
    onChange: (value: string) => void,
    options: { value: string; label: string }[],
  ): ReactNode => (
    <Select
      emptyLabel={t('common.noOptions')}
      label={label}
      placeholder={label}
      value={value}
      onChange={onChange}
      options={options}
    />
  );

  return (
    <form onSubmit={request} className="flex flex-col gap-3">
      <p className="m-0 text-sm text-muted">{t('bo.product.priceHint')}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {select(
          t('bo.product.channel'),
          channel,
          (value) => setChannel(value as Channel),
          product.salesModes.map((mode) => ({ value: mode, label: t(`bo.product.${mode}`) })),
        )}
        {select(
          t('bo.orders.currency'),
          currency,
          setCurrency,
          DISPLAY_CURRENCIES.map((value) => ({ value, label: value })),
        )}
      </div>
      {rows.map((row, index) => (
        <div key={index} className="grid gap-3 sm:grid-cols-2">
          <Input
            label={t('bo.product.minQty')}
            placeholder="100"
            inputMode="numeric"
            value={row.minQty}
            onChange={edit(index, 'minQty')}
          />
          <Input
            label={t('bo.product.price')}
            placeholder={t('bo.product.pricePlaceholder')}
            inputMode="decimal"
            value={row.price}
            onChange={edit(index, 'price')}
          />
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="ghost"
          disabled={rows.length >= 10}
          onClick={() => setRows([...rows, { minQty: '', price: '' }])}
        >
          {t('bo.product.addTier')}
        </Button>
        <Button
          type="submit"
          variant="secondary"
          loading={form.pending}
          disabled={rows.some((row) => !row.price || !row.minQty)}
        >
          {t('bo.product.requestPrices')}
        </Button>
      </div>
      <Feedback error={form.error} />
      {form.saved && (
        <p role="status" className="m-0 text-sm">
          {t('bo.product.priceRequested')}
        </p>
      )}
    </form>
  );
}
