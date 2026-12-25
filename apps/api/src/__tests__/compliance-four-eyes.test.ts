import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dataOf, draftProduct, idOf, staff } from './catalog-support.js';
import { startHarness, type Client, type Harness } from './support.js';

let h: Harness;
let catalog: Client;
let first: Client;
let second: Client;
let item: Awaited<ReturnType<typeof draftProduct>>;

const sheet = (overrides: Record<string, unknown> = {}) => ({
  originCountry: 'CN',
  hsCodeValidated: '420212',
  restrictedCountries: ['FR'],
  ...overrides,
});
const saveSheet = (who: Client, body: unknown) =>
  who.call('PUT', `/v1/admin/compliance/products/${item.id}`, body);
const patch = (body: unknown, variant = false) =>
  catalog.call(
    'PATCH',
    `/v1/admin/products/${item.id}${variant ? `/variants/${item.variantId}` : ''}`,
    body,
  );

beforeAll(async () => {
  h = await startHarness();
  catalog = await staff(h, 'vente@example.test', 'catalog_manager');
  first = await staff(h, 'douane-1@example.test', 'compliance_manager');
  second = await staff(h, 'douane-2@example.test', 'compliance_manager');
  item = await draftProduct(catalog, 'FOUR-1');
});
afterAll(async () => {
  await h.stop();
});

describe('fiche de conformité', () => {
  it('accepte une première saisie et une restriction ajoutée', async () => {
    expect((await saveSheet(first, sheet())).status).toBe(200);
    const more = sheet({ restrictedCountries: ['FR', 'DE'] });
    expect((await saveSheet(first, more)).status).toBe(200);
  });

  it('refuse à une seule personne de changer le code HS ou de lever une restriction', async () => {
    for (const change of [{ hsCodeValidated: '999999' }, { restrictedCountries: ['DE'] }]) {
      const reply = await saveSheet(first, sheet({ restrictedCountries: ['FR', 'DE'], ...change }));
      expect(reply.body.error.code).toBe('approval_required');
    }
  });

  it('applique le changement approuvé par une seconde personne', async () => {
    const change = { target: 'sheet', productId: item.id, input: sheet() };
    expect((await catalog.post('/v1/admin/product-changes', change)).status).toBe(403);
    const asked = await first.post('/v1/admin/product-changes', change);
    expect(asked.status).toBe(201);
    const url = `/v1/admin/product-changes/${idOf(asked)}`;
    expect((await first.post(`${url}/approve`, {})).status).toBe(403);
    expect((await second.post(`${url}/approve`, {})).status).toBe(201);
    expect((await first.post(`${url}/execute`, {})).status).toBe(201);
    const rows = dataOf<{ restrictedCountries: string[] }[]>(
      await first.get(`/v1/admin/compliance/products/${item.id}`),
    );
    expect(rows[0]!.restrictedCountries).toEqual(['FR']);
  });
});

describe('fiche produit en vente', () => {
  it('reste libre tant que le produit n’a aucun prix', async () => {
    expect((await patch({ netWeightG: 90 })).status).toBe(200);
  });

  it('exige deux personnes dès qu’un prix existe', async () => {
    await h.owner.query(
      `INSERT INTO price_tier (product_id, channel, currency, min_qty, unit_price)
       VALUES ($1, 'wholesale', 'EUR', 6, 5)`,
      [item.id],
    );
    for (const [change, variant] of [
      [{ netWeightG: 10 }, false],
      [{ grossWeightG: 11 }, false],
      [{ hsCode: '111111' }, false],
      [{ originCountry: 'VN' }, false],
      [{ weightG: 1 }, true],
    ] as const) {
      const reply = await patch(change, variant);
      expect(reply.body.error.code).toBe('approval_required');
    }
    // Renvoyer la valeur en place n'est pas un changement.
    expect((await patch({ netWeightG: 90, isFeatured: true })).status).toBe(200);
  });

  it('applique le nouveau poids après approbation', async () => {
    const asked = await first.post('/v1/admin/product-changes', {
      target: 'product',
      productId: item.id,
      input: { netWeightG: 10 },
    });
    const url = `/v1/admin/product-changes/${idOf(asked)}`;
    await second.post(`${url}/approve`, {});
    expect((await first.post(`${url}/execute`, {})).status).toBe(201);
    const { rows } = await h.owner.query<{ net_weight_g: number }>(
      'SELECT net_weight_g FROM product WHERE id = $1',
      [item.id],
    );
    expect(rows[0]!.net_weight_g).toBe(10);
  });
});
