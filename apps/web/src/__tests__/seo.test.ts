// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { pageMetadata } from '../lib/metadata';
import robots from '../app/robots';
import { sitemapFile, sitemapIndex } from '../lib/sitemap';

const params = (locale: string) => ({ params: Promise.resolve({ locale }) });
const SITE = 'https://fanours.nagoloum.dev';

describe('SEO', () => {
  it('donne une canonique absolue et les trois langues avec x-default', async () => {
    const metadata = await pageMetadata('contact.title', { path: 'contact' })(params('zh-cn'));
    expect(metadata.alternates).toEqual({
      canonical: `${SITE}/zh-cn/contact`,
      languages: {
        fr: `${SITE}/fr/contact`,
        en: `${SITE}/en/contact`,
        'zh-cn': `${SITE}/zh-cn/contact`,
        'x-default': `${SITE}/fr/contact`,
      },
    });
  });

  it('sort une page privée de l index, sans canonique', async () => {
    const metadata = await pageMetadata('cart.title', { index: false })(params('fr'));
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(metadata.alternates).toBeUndefined();
  });

  it('exclut les pages privées pour tous les robots', () => {
    const { rules, sitemap } = robots();
    expect(rules).toMatchObject({ userAgent: '*' });
    expect(JSON.stringify(rules)).toContain('/en/panier');
    expect(sitemap).toBe(`${SITE}/sitemap.xml`);
  });

  it('indexe six plans, sans page privée ni index imbriqué', async () => {
    const index = sitemapIndex();
    expect(index.match(/<sitemap>/g)).toHaveLength(6);
    const pages = (await sitemapFile('en-pages.xml'))!;
    expect(pages).toContain(`<loc>${SITE}/en/catalogue</loc>`);
    expect(pages).not.toContain('panier');
    expect(await sitemapFile('de-pages.xml')).toBeNull();
  });

  it('ne liste que les produits disponibles, page après page', async () => {
    const page = (slug: string, inStock: boolean, nextCursor: string | null) =>
      new Response(JSON.stringify({ data: { items: [{ slug, inStock }], nextCursor } }));
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(page('tasse', true, 'abc'))
      .mockResolvedValueOnce(page('epuise', false, null));
    vi.stubGlobal('fetch', fetch);
    const xml = (await sitemapFile('fr-products.xml'))!;
    expect(xml).toContain(`${SITE}/fr/produits/tasse`);
    expect(xml).not.toContain('epuise');
    expect(fetch.mock.calls[1]![0]).toContain('cursor=abc');
    vi.unstubAllGlobals();
  });
});
