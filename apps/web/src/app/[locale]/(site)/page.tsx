import { createTranslator } from '@fanours/i18n';
import { HomePage, type HomeContent } from '@/components/pages/home';
import { localeOf, type LocaleParams } from '@/lib/locale';
import { pageMetadata } from '@/lib/metadata';
import { websiteJsonLd } from '@/lib/seo';
import { publicApi } from '@/lib/server-api';
import type { Category, SearchItem, Slide } from '@/lib/shop-types';

export const generateMetadata = pageMetadata('app.name', { path: '' });

export default async function Page({ params }: LocaleParams) {
  const locale = await localeOf(params);
  // L'accueil reste lisible si le catalogue ne répond pas.
  const read = <T,>(path: string) => publicApi<T>(path).catch(() => null);
  const [slides, categories, featured] = await Promise.all([
    read<{ slides: Slide[] }>(`slides?locale=${locale}`),
    read<{ categories: Category[] }>(`categories?locale=${locale}`),
    read<{ items: SearchItem[] }>(`search?locale=${locale}&featured=true&limit=8`),
  ]);
  const content: HomeContent = {
    slides: slides?.slides ?? [],
    // Lecture en échec : absent et non vide, pour ne pas annoncer un catalogue en préparation.
    ...(categories ? { categories: categories.categories } : {}),
    ...(featured ? { featured: featured.items } : {}),
  };
  const jsonLd = websiteJsonLd(locale, createTranslator(locale)('home.subtitle'));
  return (
    <>
      <script type="application/ld+json">
        {JSON.stringify(jsonLd).replaceAll('<', '\\u003c')}
      </script>
      <HomePage locale={locale} {...content} />
    </>
  );
}
