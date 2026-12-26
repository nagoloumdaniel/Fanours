// Pages éditoriales et redirections : brouillon invisible, chemins internes seulement.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dataOf, idOf, staff } from './catalog-support.js';
import { Client, startHarness, type Harness } from './support.js';

let h: Harness;
let marketing: Client;
let support: Client;
let visitor: Client;
let id: string;

const translation = (locale: string) => ({
  locale,
  title: `Guide ${locale}`,
  body: 'Texte [interne](/fr/contact).',
  metaTitle: null,
  metaDescription: null,
});

beforeAll(async () => {
  h = await startHarness();
  marketing = await staff(h, 'mkt@example.test', 'marketing_manager');
  support = await staff(h, 'sup@example.test', 'support_agent');
  visitor = new Client(h);
});
afterAll(async () => {
  await h.stop();
});

const publicPage = (slug: string) => visitor.get(`/v1/content/pages/${slug}?locale=en`);
const redirects = async () =>
  dataOf<{ redirects: { from: string; to: string }[] }>(await visitor.get('/v1/content/redirects'))
    .redirects;

describe('pages', () => {
  it('garde un brouillon invisible et refuse de publier sans les trois langues', async () => {
    const created = await marketing.post('/v1/admin/content/pages', { slug: 'guide' });
    expect(created.status).toBe(201);
    id = idOf(created);
    await marketing.call('PUT', `/v1/admin/content/pages/${id}`, {
      indexable: true,
      translations: [translation('fr-FR')],
    });
    expect((await marketing.post(`/v1/admin/content/pages/${id}/publish`)).status).toBe(409);
    expect((await publicPage('guide')).status).toBe(404);
  });

  it('publie, puis redirige l’ancien slug sans chaîne', async () => {
    await marketing.call('PUT', `/v1/admin/content/pages/${id}`, {
      indexable: true,
      translations: ['fr-FR', 'en', 'zh-CN'].map(translation),
    });
    expect((await marketing.post(`/v1/admin/content/pages/${id}/publish`)).status).toBe(200);
    expect((await publicPage('guide')).status).toBe(200);
    for (const slug of ['guide-douane', 'guide-douane-2026']) {
      expect((await marketing.post(`/v1/admin/content/pages/${id}/slug`, { slug })).status).toBe(
        200,
      );
    }
    const found = await redirects();
    expect(found).toContainEqual({ from: '/en/pages/guide', to: '/en/pages/guide-douane-2026' });
    expect(found).toContainEqual({
      from: '/en/pages/guide-douane',
      to: '/en/pages/guide-douane-2026',
    });
  });

  it('refuse un autre rôle', async () => {
    expect((await support.get('/v1/admin/content/pages')).status).toBe(403);
  });
});

describe('redirections', () => {
  const add = (from: string, to: string) =>
    marketing.post('/v1/admin/content/redirects', { from, to });

  it.each([
    ['/fr/a', 'https://evil.test/x'],
    ['/fr/a', '//evil.test'],
    ['/fr/a', '/fr//evil.test'],
    ['/fr/a', '/fr/\\evil.test'],
    ['/fr/account', '/fr/contact'],
    ['/fr/a', '/fr/a'],
  ])('refuse %s vers %s', async (from, to) => {
    expect((await add(from, to)).status).toBe(400);
  });

  it('refuse les chaînes et les doublons', async () => {
    expect((await add('/fr/vieux', '/fr/pages/neuf')).status).toBe(201);
    expect((await add('/fr/vieux', '/fr/contact')).status).toBe(409);
    expect((await add('/fr/plus-vieux', '/fr/vieux')).status).toBe(409);
    expect((await add('/fr/pages/neuf', '/fr/contact')).status).toBe(409);
  });
});
