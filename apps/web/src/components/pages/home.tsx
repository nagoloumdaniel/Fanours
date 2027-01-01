import { createTranslator, type Locale, type MessageKey } from '@fanours/i18n';
import { SystemState, buttonClass } from '@fanours/ui';
import { ClipboardCheck, Globe, Layers, PackageOpen, Truck } from 'lucide-react';
import Link from 'next/link';
import { pathFor } from '@/lib/locale';
import type { Category, SearchItem, Slide } from '@/lib/shop-types';
import { CartonStack } from '../carton-stack';
import { HomeSlides } from '../shop/home-slides';
import { CategoryGrid, ProductGrid } from '../shop/tiles';

export const BENEFITS = [
  ['moq', Layers],
  ['customs', Globe],
  ['quality', ClipboardCheck],
  ['incoterms', Truck],
] as const;

export interface HomeContent {
  readonly slides?: readonly Slide[];
  readonly categories?: readonly Category[];
  readonly featured?: readonly SearchItem[];
}

export function HomePage({
  locale,
  slides = [],
  categories,
  featured,
}: HomeContent & { readonly locale: Locale }) {
  const t = createTranslator(locale);
  // Lu et vide des deux côtés. Absent (lecture en échec) ne veut pas dire vide.
  const empty = categories?.length === 0 && featured?.length === 0;
  const catalog = (
    <Link
      href={pathFor(locale, 'catalogue')}
      className={buttonClass(empty ? 'secondary' : 'primary', 'lg')}
    >
      {t('home.cta.catalog')}
    </Link>
  );
  const register = (
    <Link
      href={pathFor(locale, 'register')}
      className={
        empty
          ? buttonClass('primary', 'lg')
          : 'inline-flex min-h-11 items-center text-ink underline'
      }
    >
      {t('home.account.cta')}
    </Link>
  );
  return (
    <div className="flex flex-col gap-16 md:gap-24">
      <section className="grid items-center gap-10 lg:grid-cols-[3fr_2fr]">
        <div className="flex min-w-0 flex-col items-start gap-5">
          <h1 className="m-0 max-w-[16ch] text-4xl leading-[1.1] font-extrabold md:text-5xl">
            {t('home.title')}
          </h1>
          <p className="m-0 max-w-[48ch] text-lg text-muted">{t('home.subtitle')}</p>
          <div className="mt-2 flex flex-wrap items-center gap-x-6 gap-y-2">
            {empty ? register : catalog}
            {empty ? catalog : register}
          </div>
        </div>
        <CartonStack className="w-full max-w-56 justify-self-center text-muted lg:max-w-md lg:justify-self-end" />
      </section>

      {slides.length > 0 && <HomeSlides slides={slides} />}

      {empty && (
        <SystemState
          variant="empty"
          title={t('catalog.empty.title')}
          description={t('catalog.empty.description')}
          icon={<PackageOpen className="size-6" />}
        />
      )}

      {categories && categories.length > 0 && (
        <section aria-labelledby="home-categories" className="flex flex-col gap-4">
          <h2 id="home-categories" className="m-0 text-2xl">
            {t('home.categories.title')}
          </h2>
          <CategoryGrid categories={categories.filter((category) => !category.parentId)} />
        </section>
      )}

      {featured && featured.length > 0 && (
        <section aria-labelledby="home-featured" className="flex flex-col gap-4">
          <h2 id="home-featured" className="m-0 text-2xl">
            {t('home.featured.title')}
          </h2>
          <ProductGrid items={featured} />
        </section>
      )}

      <ul className="m-0 list-none p-0 grid gap-x-12 gap-y-8 md:grid-cols-2">
        {BENEFITS.map(([name, Icon]) => (
          <li key={name} className="flex gap-4">
            <Icon aria-hidden="true" className="mt-0.5 size-6 shrink-0 text-muted" />
            <div className="min-w-0">
              <p className="m-0 font-heading text-lg font-bold">
                {t(`home.benefits.${name}.title` satisfies MessageKey)}
              </p>
              <p className="m-0 mt-1 max-w-[46ch] text-muted">
                {t(`home.benefits.${name}.body` satisfies MessageKey)}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
