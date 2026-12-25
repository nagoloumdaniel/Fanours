import { HomePage, type HomeContent } from '@/components/pages/home';
import { localeOf, type LocaleParams } from '@/lib/locale';
import { publicApi } from '@/lib/server-api';
import type { Category, SearchItem, Slide } from '@/lib/shop-types';

export const revalidate = 60;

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
    categories: categories?.categories ?? [],
    featured: featured?.items ?? [],
  };
  return <HomePage locale={locale} {...content} />;
}
