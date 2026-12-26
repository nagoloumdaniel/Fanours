'use client';

import { useI18n } from '@fanours/i18n';
import { CategoryCard, ProductCard } from '@fanours/ui';
import Link from 'next/link';
import { pathFor } from '@/lib/locale';
import { mediaUrl } from '@/lib/media';
import { useFormats } from '@/lib/shop';
import type { Category, SearchItem } from '@/lib/shop-types';

export function ProductTile({ item }: { readonly item: SearchItem }) {
  const { locale, t } = useI18n();
  const { money } = useFormats();
  const image = mediaUrl(item.imageKey);
  return (
    <ProductCard
      {...(image ? { imageUrl: image } : {})}
      href={pathFor(locale, `produits/${encodeURIComponent(item.slug)}`)}
      linkAs={Link}
      name={item.name}
      priceLabel={
        item.unitAmountMinor === null
          ? t('product.price.none')
          : money(item.unitAmountMinor, item.currency)
      }
      {...(item.unitAmountMinor === null ? {} : { priceUnit: t('product.price.unit') })}
      stock={{
        tone: item.inStock ? 'success' : 'neutral',
        label: t(item.inStock ? 'product.availability.inStock' : 'product.availability.outOfStock'),
      }}
      details={[{ label: t('common.moq'), value: String(item.moq) }]}
    />
  );
}

export const gridClass = 'm-0 grid list-none grid-cols-2 gap-3 p-0 md:grid-cols-3 md:gap-4';

export function ProductGrid({ items }: { readonly items: readonly SearchItem[] }) {
  return (
    <ul className={`${gridClass} lg:grid-cols-4`}>
      {items.map((item) => (
        <li key={item.id} className="grid min-w-0">
          <ProductTile item={item} />
        </li>
      ))}
    </ul>
  );
}

export function CategoryGrid({ categories }: { readonly categories: readonly Category[] }) {
  const { locale, t } = useI18n();
  return (
    <ul className={gridClass}>
      {categories.map((category) => (
        <li key={category.id} className="grid min-w-0">
          <CategoryCard
            {...(mediaUrl(category.imageKey) ? { imageUrl: mediaUrl(category.imageKey)! } : {})}
            href={`${pathFor(locale, 'catalogue')}?category=${encodeURIComponent(category.slug)}`}
            linkAs={Link}
            name={category.name}
            {...(category.description ? { description: category.description } : {})}
            ctaLabel={t('catalog.category.cta')}
          />
        </li>
      ))}
    </ul>
  );
}
