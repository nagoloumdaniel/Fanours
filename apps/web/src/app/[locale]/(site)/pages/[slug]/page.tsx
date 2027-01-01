import { SLUG_PATTERN } from '@fanours/domain';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { RichText } from '@/components/content/rich-text';
import { localeOf } from '@/lib/locale';
import { alternatesOf, OG_IMAGE } from '@/lib/seo';
import { publicApi } from '@/lib/server-api';
import { PageTitle } from '@/components/shared/page-title';

interface Page {
  readonly title: string;
  readonly body: string;
  readonly metaTitle: string | null;
  readonly metaDescription: string | null;
  readonly indexable: boolean;
}

type Params = { readonly params: Promise<{ readonly locale: string; readonly slug: string }> };

async function load(params: Params['params']) {
  const { slug } = await params;
  const locale = await localeOf(params);
  const page =
    SLUG_PATTERN.test(slug) && slug.length <= 80
      ? await publicApi<Page>(`content/pages/${slug}?locale=${locale}`)
      : null;
  if (!page) notFound();
  return { page, locale, slug };
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { page, locale, slug } = await load(params);
  const alternates = alternatesOf(locale, `pages/${slug}`);
  const title = `${page.metaTitle || page.title} | Fanours`;
  const description = page.metaDescription ?? undefined;
  return {
    title,
    ...(description ? { description } : {}),
    alternates,
    ...(page.indexable ? {} : { robots: { index: false, follow: true } }),
    openGraph: { type: 'article', url: alternates.canonical, title, images: [OG_IMAGE] },
  };
}

export default async function ContentPage({ params }: Params) {
  const { page } = await load(params);
  return (
    <article className="mx-auto flex max-w-3xl flex-col gap-6">
      <PageTitle title={page.title} />
      <RichText body={page.body} />
    </article>
  );
}
