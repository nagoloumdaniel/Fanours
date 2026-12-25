'use client';

import { useI18n } from '@fanours/i18n';
import { Button, Checkbox, Input, Select, SystemState } from '@fanours/ui';
import { PackageOpen, Search, SlidersHorizontal } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, ApiFailure, type FailureCode } from '@/lib/api';
import { query } from '@/lib/shop';
import type { SearchResult } from '@/lib/shop-types';
import { Failed, Loading } from '../shop/states';
import { ProductGrid } from '../shop/tiles';

const FILTERS = [
  'q',
  'category',
  'salesMode',
  'inStock',
  'featured',
  'minPrice',
  'maxPrice',
  'sort',
] as const;
const SORTS = ['relevance', 'newest', 'price_asc', 'price_desc', 'availability'] as const;

/** Saisie en unités (EUR) ; l'API attend des centimes. */
const toMinor = (value: string | null) => {
  const number = Number((value ?? '').replace(',', '.'));
  return value && Number.isFinite(number) && number >= 0
    ? String(Math.round(number * 100))
    : undefined;
};

/** Champ texte appliqué à l'adresse après une courte pause : aucun bouton à presser. */
function useDelayed(current: string, apply: (value: string) => void) {
  const [draft, setDraft] = useState(current);
  useEffect(() => setDraft(current), [current]);
  useEffect(() => {
    if (draft === current) return;
    const timer = setTimeout(() => apply(draft), 350);
    return () => clearTimeout(timer);
  }, [draft, current, apply]);
  return [draft, setDraft] as const;
}

export function CatalogPage() {
  const { locale, t } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const value = (name: (typeof FILTERS)[number]) => params.get(name) ?? '';
  const [open, setOpen] = useState(false);

  const set = (name: (typeof FILTERS)[number], next: string) => {
    // Relu de la barre d'adresse : deux champs différés ne s'écrasent pas.
    const search = new URLSearchParams(window.location.search);
    if (next) search.set(name, next);
    else search.delete(name);
    router.replace(`${pathname}${search.size ? `?${search}` : ''}`, { scroll: false });
  };
  const [q, setQ] = useDelayed(value('q'), (next) => set('q', next));
  const [minPrice, setMinPrice] = useDelayed(value('minPrice'), (next) => set('minPrice', next));
  const [maxPrice, setMaxPrice] = useDelayed(value('maxPrice'), (next) => set('maxPrice', next));

  const search = query({
    locale,
    q: value('q').trim().slice(0, 80),
    category: value('category'),
    salesMode: value('salesMode'),
    inStock: value('inStock'),
    featured: value('featured'),
    minPrice: toMinor(value('minPrice')),
    maxPrice: toMinor(value('maxPrice')),
    sort: value('sort'),
  });

  const [result, setResult] = useState<SearchResult>();
  const [failure, setFailure] = useState<FailureCode>();
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);

  const load = async (cursor?: string) =>
    api<SearchResult>(`search?${search}${cursor ? `&cursor=${cursor}` : ''}`);
  const codeOf = (error: unknown) => (error instanceof ApiFailure ? error.code : 'network');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setFailure(undefined);
    load()
      .then(
        (found) => active && setResult(found),
        (error: unknown) => active && setFailure(codeOf(error)),
      )
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
    // `load` ne dépend que de `search`.
  }, [search, attempt]);

  const more = () => {
    if (!result?.nextCursor) return;
    setLoading(true);
    load(result.nextCursor)
      .then(
        (found) => setResult({ ...found, items: [...result.items, ...found.items] }),
        (error: unknown) => setFailure(codeOf(error)),
      )
      .finally(() => setLoading(false));
  };

  const filtered = FILTERS.some((name) => name !== 'sort' && value(name) !== '');
  const money = (name: 'min' | 'max', current: string, change: (next: string) => void) => (
    <Input
      inputMode="decimal"
      maxLength={9}
      label={t(`catalog.filter.${name}Price`)}
      placeholder={t(`catalog.filter.${name}Price.placeholder`)}
      value={current}
      onChange={change}
    />
  );

  return (
    <div className="flex flex-col gap-6">
      <h1 className="m-0 text-3xl">{t('catalog.title')}</h1>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1">
          <Input
            type="search"
            maxLength={80}
            label={t('catalog.search.label')}
            placeholder={t('catalog.search.placeholder')}
            iconStart={<Search className="size-4" />}
            value={q}
            onChange={setQ}
          />
        </div>
        <div className="sm:w-56">
          <Select
            emptyLabel={t('common.noOptions')}
            label={t('catalog.sort.label')}
            placeholder={t('catalog.sort.placeholder')}
            value={value('sort') || 'relevance'}
            onChange={(next) => set('sort', next === 'relevance' ? '' : next)}
            options={SORTS.map((sort) => ({ value: sort, label: t(`catalog.sort.${sort}`) }))}
          />
        </div>
        <Button
          variant="secondary"
          className="lg:hidden"
          iconStart={<SlidersHorizontal className="size-4" />}
          aria-expanded={open}
          aria-controls="catalog-filters"
          onClick={() => setOpen(!open)}
        >
          {t('catalog.filters')}
        </Button>
      </div>

      <div className="grid gap-6 lg:grid-cols-[16rem_1fr]">
        <div
          id="catalog-filters"
          className={`${open ? 'flex' : 'hidden'} min-w-0 flex-col gap-4 lg:flex`}
        >
          <Select
            emptyLabel={t('common.noOptions')}
            label={t('catalog.filter.category')}
            placeholder={t('catalog.filter.category.placeholder')}
            value={value('category') || 'all'}
            onChange={(next) => set('category', next === 'all' ? '' : next)}
            options={[
              { value: 'all', label: t('catalog.filter.all') },
              ...(result?.facets.categories ?? []).map((facet) => ({
                value: facet.slug,
                label: `${facet.name} (${facet.count})`,
              })),
            ]}
          />
          <Select
            emptyLabel={t('common.noOptions')}
            label={t('catalog.filter.salesMode')}
            placeholder={t('catalog.filter.salesMode.placeholder')}
            value={value('salesMode') || 'all'}
            onChange={(next) => set('salesMode', next === 'all' ? '' : next)}
            options={[
              { value: 'all', label: t('catalog.filter.all') },
              ...(result?.facets.salesModes ?? []).map((facet) => ({
                value: facet.value,
                label: `${t(`sales.${facet.value}`)} (${facet.count})`,
              })),
            ]}
          />
          <div className="grid grid-cols-2 gap-3">
            {money('min', minPrice, setMinPrice)}
            {money('max', maxPrice, setMaxPrice)}
          </div>
          <Checkbox
            label={t('catalog.filter.inStock')}
            checked={value('inStock') === 'true'}
            onChange={(checked) => set('inStock', checked ? 'true' : '')}
          />
          <Checkbox
            label={t('catalog.filter.featured')}
            checked={value('featured') === 'true'}
            onChange={(checked) => set('featured', checked ? 'true' : '')}
          />
          {filtered && (
            <Button variant="secondary" onClick={() => router.replace(pathname, { scroll: false })}>
              {t('catalog.filter.reset')}
            </Button>
          )}
        </div>

        <section
          aria-label={t('catalog.results.label')}
          aria-busy={loading}
          className="flex min-w-0 flex-col gap-4"
        >
          {failure ? (
            <Failed code={failure} onRetry={() => setAttempt((n) => n + 1)} />
          ) : !result ? (
            <Loading />
          ) : (
            <>
              <p role="status" className="m-0 text-sm text-muted">
                {t('catalog.results.count', { count: result.total })}
              </p>
              {result.items.length === 0 ? (
                <SystemState
                  variant="empty"
                  headingLevel="h2"
                  title={t(filtered ? 'state.empty.title' : 'catalog.empty.title')}
                  description={t(filtered ? 'catalog.filter.none' : 'catalog.empty.description')}
                  icon={<PackageOpen className="size-6" />}
                />
              ) : (
                <ProductGrid items={result.items} />
              )}
              {result.nextCursor && (
                <Button
                  variant="secondary"
                  disabled={loading}
                  onClick={more}
                  className="self-center"
                >
                  {t('catalog.more')}
                </Button>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
