import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { draftProduct, staff } from './catalog-support.js';
import { startHarness, type Client, type Harness } from './support.js';

let h: Harness;
let catalog: Client;
let marketing: Client;
let compliance: Client;
let item: Awaited<ReturnType<typeof draftProduct>>;

beforeAll(async () => {
  h = await startHarness();
  catalog = await staff(h, 'droits-a@example.test', 'catalog_manager');
  marketing = await staff(h, 'droits-b@example.test', 'marketing_manager');
  compliance = await staff(h, 'droits-c@example.test', 'compliance_manager');
  item = await draftProduct(catalog, 'SPLIT-1');
});
afterAll(async () => {
  await h.stop();
});

const patch = async (who: Client, body: unknown, variant = false) =>
  (
    await who.call(
      'PATCH',
      `/v1/admin/products/${item.id}${variant ? `/variants/${item.variantId}` : ''}`,
      body,
    )
  ).status;

describe('champs sensibles d’un produit', () => {
  it('réserve minimum, multiple et canaux à qui gère les prix', async () => {
    for (const who of [marketing, compliance]) {
      expect(await patch(who, { moq: 1 })).toBe(403);
      expect(await patch(who, { orderMultiple: 1 })).toBe(403);
      expect(await patch(who, { salesModes: ['retail'] })).toBe(403);
      expect(await patch(who, { moq: 1 }, true)).toBe(403);
    }
    // Qui gère les prix ne change plus seul le minimum : voir minimum-order.test.ts.
    expect(await patch(catalog, { moq: 12 })).toBe(409);
    expect(await patch(catalog, { moq: 6, orderMultiple: 6 })).toBe(200);
  });

  it('laisse le code HS à la conformité et au catalogue, pas au marketing', async () => {
    expect(await patch(marketing, { hsCode: '420212' })).toBe(403);
    expect(await patch(compliance, { hsCode: '420212' })).toBe(200);
    expect(await patch(catalog, { hsCode: '420222' })).toBe(200);
  });

  it('laisse le marketing mettre un produit en avant', async () => {
    expect(await patch(marketing, { isFeatured: true })).toBe(200);
  });
});

describe('limite des routes d’administration', () => {
  it('répond 429 au-delà de 300 appels par minute et par compte, refus compris', async () => {
    const support = await staff(h, 'droits-d@example.test', 'support_agent');
    const statuses: number[] = [];
    for (let call = 0; call < 301; call += 1) {
      statuses.push((await support.get('/v1/admin/products')).status);
    }
    expect(statuses.slice(0, 300).every((status) => status === 403)).toBe(true);
    expect(statuses[300]).toBe(429);
  });
});
