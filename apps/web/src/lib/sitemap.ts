import { LOCALES, SUPPORTED_LOCALES, type Locale } from '@fanours/i18n';
import { publicApi } from './server-api';
import { alternatesOf, siteUrl, urlOf } from './seo';
import type { SearchResult } from './shop-types';

/** Pages publiques et indexables, avec le même chemin dans les trois langues. */
export const PUBLIC_PATHS = [
  '',
  'catalogue',
  'contact',
  'conditions',
  'confidentialite',
  'mentions-legales',
];

// Pas d'index d'index : le protocole l'interdit. Un seul niveau, par langue et par type.
const TYPES = ['pages', 'products'] as const;
/** shortcut: 10 000 produits par langue ; au-delà, découper le plan des produits. */
const MAX_REQUESTS = 208;

const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;');

const document_ = (root: string, body: string, extra = '') =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<${root} xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"${extra}>\n${body}\n</${root}>\n`;

export const sitemapIndex = () =>
  document_(
    'sitemapindex',
    SUPPORTED_LOCALES.flatMap((locale) =>
      TYPES.map(
        (type) =>
          `<sitemap><loc>${escape(`${siteUrl()}/sitemaps/${LOCALES[locale].route}-${type}.xml`)}</loc></sitemap>`,
      ),
    ).join('\n'),
  );

async function pages(locale: Locale): Promise<string> {
  // API indisponible : les pages fixes restent annoncées.
  const published = await publicApi<{ pages: { slug: string }[] }>(
    `content/pages?locale=${locale}`,
  ).catch(() => null);
  const paths = [...PUBLIC_PATHS, ...(published?.pages ?? []).map((page) => `pages/${page.slug}`)];
  const entries = paths.map((path) => {
    const links = Object.entries(alternatesOf(locale, path).languages)
      .map(
        ([lang, href]) => `<xhtml:link rel="alternate" hreflang="${lang}" href="${escape(href)}"/>`,
      )
      .join('');
    return `<url><loc>${escape(urlOf(locale, path))}</loc>${links}</url>`;
  });
  return document_('urlset', entries.join('\n'), ' xmlns:xhtml="http://www.w3.org/1999/xhtml"');
}

/** Produits publiés et disponibles : une rupture de stock sort du plan du site. */
async function products(locale: Locale): Promise<string> {
  const entries: string[] = [];
  let cursor: string | null = null;
  for (let call = 0; call < MAX_REQUESTS; call += 1) {
    const after: string = cursor ? `&cursor=${cursor}` : '';
    const found: SearchResult | null = await publicApi<SearchResult>(
      `search?locale=${locale}&limit=48${after}`,
    );
    for (const item of found?.items ?? []) {
      if (!item.inStock) continue;
      const url = urlOf(locale, `produits/${encodeURIComponent(item.slug)}`);
      entries.push(`<url><loc>${escape(url)}</loc></url>`);
    }
    cursor = found?.nextCursor ?? null;
    if (!cursor) break;
  }
  return document_('urlset', entries.join('\n'));
}

/** `null` si le nom ne désigne aucun plan. */
export async function sitemapFile(name: string): Promise<string | null> {
  for (const locale of SUPPORTED_LOCALES) {
    const route = LOCALES[locale].route;
    if (name === `${route}-pages.xml`) return pages(locale);
    if (name === `${route}-products.xml`) return products(locale);
  }
  return null;
}
