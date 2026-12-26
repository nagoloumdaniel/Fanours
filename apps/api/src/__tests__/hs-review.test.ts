import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dataOf, staff } from './catalog-support.js';
import { classify, shippingWorld, type ShippingWorld } from './shipment-support.js';
import { startHarness, type Harness } from './support.js';

let h: Harness;
let world: ShippingWorld;
let productId: string;

beforeAll(async () => {
  h = await startHarness();
  world = await shippingWorld(h);
  const found = await h.owner.query<{ product_id: string }>(
    'SELECT product_id FROM product_variant WHERE id = $1',
    [world.variantId],
  );
  productId = found.rows[0]!.product_id;
});
afterAll(async () => {
  await h.stop();
});

const propose = (body: Record<string, unknown> = {}) => ({
  productId,
  hsCode: '691110',
  sourceUrl: 'https://douane.example.test/avis',
  ...body,
});
const sheet = async () =>
  (
    await h.owner.query<{ code: string | null }>(
      'SELECT hs_code_validated AS code FROM product_compliance WHERE product_id = $1',
      [productId],
    )
  ).rows[0]?.code ?? null;

describe('revue du code SH', () => {
  it('exige six chiffres, une source en ligne et la permission', async () => {
    const { compliance, finance } = world;
    expect(
      (await compliance.post('/v1/admin/hs-reviews', propose({ hsCode: '6911' }))).status,
    ).toBe(400);
    const scripted = propose({ sourceUrl: 'javascript:alert(1)' });
    expect((await compliance.post('/v1/admin/hs-reviews', scripted)).status).toBe(400);
    expect((await finance.post('/v1/admin/hs-reviews', propose())).status).toBe(403);
    expect(await sheet()).toBeNull();
  });

  it('ne valide qu’avec une seconde personne', async () => {
    const second = await staff(h, 'conformite-b@example.test', 'compliance_manager');
    const made = await world.compliance.post('/v1/admin/hs-reviews', propose());
    expect(made.status).toBe(201);
    const { id } = dataOf<{ id: string }>(made);
    // Une seule proposition en attente par produit.
    expect((await second.post('/v1/admin/hs-reviews', propose())).status).toBe(409);
    expect(await sheet()).toBeNull();

    const decide = `/v1/admin/hs-reviews/${id}/decision`;
    const yes = { decision: 'confirm', note: 'Avis relu' };
    expect((await world.compliance.post(decide, yes)).status).toBe(403);
    expect((await second.post(decide, yes)).status).toBe(200);
    expect(await sheet()).toBe('691110');
    expect((await second.post(decide, { decision: 'reject', note: 'trop tard' })).status).toBe(409);
    expect(dataOf(await second.get('/v1/admin/hs-reviews'))).toMatchObject([
      { id, status: 'confirmed', hsCode: '691110' },
    ]);
  });

  it('laisse la fiche intacte après un rejet', async () => {
    await classify(h, world, '691110');
    const made = await world.compliance.post('/v1/admin/hs-reviews', propose({ hsCode: '940360' }));
    const second = await staff(h, 'conformite-c@example.test', 'compliance_manager');
    await second.post(`/v1/admin/hs-reviews/${dataOf<{ id: string }>(made).id}/decision`, {
      decision: 'reject',
      note: 'Mauvaise position',
    });
    expect(await sheet()).toBe('691110');
  });

  it('refuse en base une confirmation par son auteur ou une ligne née confirmée', async () => {
    await expect(
      h.appPool.query(
        `INSERT INTO hs_review (product_id, hs_code, source_url, requested_by, status,
           reviewed_by, reviewed_at)
         SELECT $1, '691110', 'https://x.test', a.id, 'confirmed', b.id, now()
         FROM "user" a, "user" b WHERE a.id <> b.id LIMIT 1`,
        [productId],
      ),
    ).rejects.toThrow(/hs_review/);
  });
});
