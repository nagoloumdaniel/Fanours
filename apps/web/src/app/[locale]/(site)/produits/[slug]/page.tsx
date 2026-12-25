import { createTranslator, LOCALES, SUPPORTED_LOCALES } from '@fanours/i18n';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { ProductPage } from '@/components/pages/product';
import { localeOf, pathFor } from '@/lib/locale';
import { publicApi } from '@/lib/server-api';
import type { Product, Tier } from '@/lib/shop-types';

// Le slug vient de la base : le refus par défaut du segment de langue ne vaut pas ici.
export const dynamicParams = true;
export const revalidate = 60;

const SITE_URL = process.env['APP_BASE_URL'] ?? 'https://fanours.nagoloum.dev';

interface Props {
  readonly params: Promise<{ locale: string; slug: string }>;
}

const load = cache(async (params: Props['params']) => {
  const { slug } = await params;
  const locale = await localeOf(params);
  const path = `products/${encodeURIComponent(decodeURIComponent(slug))}`;
  const product = await publicApi<Product>(`${path}?locale=${locale}`);
  if (!product) notFound();
  const found = await publicApi<{ tiers: Tier[] }>(`${path}/tiers?locale=${locale}&currency=EUR`);
  return { locale, product, tiers: found?.tiers ?? [] };
});

const urlOf = (locale: (typeof SUPPORTED_LOCALES)[number], slug: string) =>
  `${SITE_URL}${pathFor(locale, `produits/${encodeURIComponent(slug)}`)}`;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, product } = await load(params);
  const t = createTranslator(locale);
  const description = product.seoDesc ?? product.shortDesc;
  const languages = Object.fromEntries(
    SUPPORTED_LOCALES.flatMap((other) => {
      const slug = product.slugs[other];
      return slug ? [[LOCALES[other].route, urlOf(other, slug)]] : [];
    }),
  );
  const fallback = product.slugs['fr-FR'];
  return {
    title: product.seoTitle ?? `${product.name} | ${t('app.name')}`,
    ...(description ? { description } : {}),
    alternates: {
      canonical: urlOf(locale, product.slugs[locale]!),
      languages: { ...languages, ...(fallback ? { 'x-default': urlOf('fr-FR', fallback) } : {}) },
    },
  };
}

export default async function Page({ params }: Props) {
  const { locale, product, tiers } = await load(params);
  const t = createTranslator(locale);
  const url = urlOf(locale, product.slugs[locale]!);
  // Le prix annoncé aux moteurs est celui du palier d'entrée, visible dans le tableau.
  const channel = product.salesModes.includes('wholesale') ? 'wholesale' : 'retail';
  const entry = tiers
    .filter((tier) => tier.channel === channel)
    .sort((a, b) => a.minQty - b.minQty)[0];
  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: product.name,
      sku: product.sku,
      ...(product.shortDesc ? { description: product.shortDesc } : {}),
      ...(entry
        ? {
            offers: {
              '@type': 'Offer',
              url,
              priceCurrency: 'EUR',
              price: (entry.unitAmountMinor / 100).toFixed(2),
              eligibleQuantity: { '@type': 'QuantitativeValue', minValue: entry.minQty },
              availability: `https://schema.org/${
                product.variants.some((variant) => variant.inStock) ? 'InStock' : 'OutOfStock'
              }`,
            },
          }
        : {}),
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { name: t('catalog.title'), item: `${SITE_URL}${pathFor(locale, 'catalogue')}` },
        { name: product.name, item: url },
      ].map((element, i) => ({ '@type': 'ListItem', position: i + 1, ...element })),
    },
  ];
  return (
    <>
      <script type="application/ld+json">
        {JSON.stringify(jsonLd).replaceAll('<', '\\u003c')}
      </script>
      <ProductPage product={product} tiers={tiers} />
    </>
  );
}
