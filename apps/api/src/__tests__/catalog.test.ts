import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dataOf, draftProduct, idOf, product, staff } from './catalog-support.js';
import { Client, registerVerified, signIn, startHarness, type Harness } from './support.js';

let h: Harness;
let manager: Client;

beforeAll(async () => {
  h = await startHarness();
  manager = await staff(h, 'catalogue@example.test', 'catalog_manager');
});
afterAll(async () => {
  await h.stop();
});

const tier = (productId: string) =>
  h.owner.query(
    `INSERT INTO price_tier (product_id, channel, currency, min_qty, unit_price)
     VALUES ($1, 'wholesale', 'EUR', 6, 4.5)`,
    [productId],
  );

const publish = (id: string) =>
  manager.post(`/v1/admin/products/${id}/status`, { status: 'published' });

describe('accès à l’administration du catalogue', () => {
  it('refuse le visiteur, le client et le rôle sans permission', async () => {
    expect((await new Client(h).post('/v1/admin/products', product('NO-1'))).status).toBe(401);
    await registerVerified(h, 'client@example.test');
    const { client } = await signIn(h, 'client@example.test');
    expect((await client.post('/v1/admin/products', product('NO-2'))).status).toBe(403);
    const support = await staff(h, 'support@example.test', 'support_agent');
    expect((await support.post('/v1/admin/products', product('NO-3'))).status).toBe(403);
    expect((await support.get('/v1/admin/products')).status).toBe(403);
  });

  it('exige l’origine et le jeton CSRF', async () => {
    const reply = await manager.post('/v1/admin/products', product('NO-4'), {
      'x-csrf-token': 'faux',
    });
    expect(reply.status).toBe(403);
  });
});

describe('catalogue', () => {
  it('ne publie qu’une fiche complète et tarifée, puis l’expose au public', async () => {
    const category = await manager.post('/v1/admin/categories', {
      translations: {
        'fr-FR': { name: 'Rangement', slug: 'rangement' },
        en: { name: 'Storage', slug: 'storage' },
      },
    });
    expect(category.status).toBe(201);
    const item = await draftProduct(manager, 'BOX-1', idOf(category));
    const visitor = new Client(h);
    expect((await visitor.get(`/v1/products/${item.slug}`)).status).toBe(404);
    expect((await publish(item.id)).status).toBe(409);
    await tier(item.id);
    expect((await publish(item.id)).status).toBe(201);

    const shown = await visitor.get(`/v1/products/${item.slug}?locale=zh-CN`);
    expect(shown.status).toBe(200);
    expect(dataOf<{ variants: { inStock: boolean }[] }>(shown).variants).toMatchObject([
      { inStock: false },
    ]);
    // Repli français pour la catégorie sans traduction chinoise.
    const tree = await visitor.get('/v1/categories?locale=zh-CN');
    expect(dataOf<{ categories: { name: string }[] }>(tree).categories[0]?.name).toBe('Rangement');
    expect((await visitor.get('/v1/categories/storage?locale=en')).status).toBe(200);

    const trail = await h.owner.query(
      `SELECT action FROM audit_log WHERE object_id = $1 ORDER BY id`,
      [item.id],
    );
    expect(trail.rows.map((row: { action: string }) => row.action)).toContain(
      'product.status_changed',
    );
    const events = await h.owner.query(
      `SELECT payload FROM outbox_event WHERE event_type = 'catalog.product_status_changed'`,
    );
    expect(events.rows).toEqual([{ payload: { from: 'draft', to: 'published' } }]);
  });

  it('refuse les doublons, la suppression d’une catégorie utilisée et une 3e profondeur', async () => {
    expect((await manager.post('/v1/admin/products', product('BOX-1'))).status).toBe(409);
    const [root] = dataOf<{ categories: { id: string }[] }>(
      await new Client(h).get('/v1/categories'),
    ).categories;
    expect((await manager.call('DELETE', `/v1/admin/categories/${root!.id}`)).status).toBe(409);
    const child = await manager.post('/v1/admin/categories', {
      parentId: root!.id,
      translations: { 'fr-FR': { name: 'Boîtes', slug: 'boites' } },
    });
    expect(child.status).toBe(201);
    const deeper = await manager.post('/v1/admin/categories', {
      parentId: idOf(child),
      translations: { 'fr-FR': { name: 'Trop', slug: 'trop' } },
    });
    expect(deeper.status).toBe(409);
  });

  it('n’expose que les diapositives actives et refuse un lien externe', async () => {
    const slide = (linkPath: string, isActive: boolean) => ({
      imageKey: 'demo/slide.webp',
      linkPath,
      isActive,
      translations: { 'fr-FR': { title: 'Accueil', ctaLabel: 'Voir' } },
    });
    expect((await manager.post('/v1/admin/slides', slide('//evil.test', true))).status).toBe(400);
    expect((await manager.post('/v1/admin/slides', slide('/catalogue', true))).status).toBe(201);
    await manager.post('/v1/admin/slides', slide('/panier', false));
    const shown = await new Client(h).get('/v1/slides');
    expect(dataOf<{ slides: unknown[] }>(shown).slides).toHaveLength(1);
  });
});
