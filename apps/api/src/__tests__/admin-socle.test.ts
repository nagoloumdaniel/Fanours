import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { draftProduct, staff } from './catalog-support.js';
import { startHarness, type Client, type Harness } from './support.js';

let h: Harness;
let manager: Client;
let productId: string;

const change = () => ({
  action: 'replace_tiers',
  productId,
  variantId: null,
  channel: 'wholesale',
  currency: 'EUR',
  tiers: [{ minQty: 1, maxQty: null, unitAmountMinor: 100 }],
});

beforeAll(async () => {
  h = await startHarness();
  manager = await staff(h, `socle-${randomUUID().slice(0, 8)}@example.test`, 'catalog_manager');
  productId = (await draftProduct(manager, 'SOC-1')).id;
});
afterAll(async () => {
  await h.stop();
});

describe('action privilégiée', () => {
  it('exige un second facteur saisi depuis moins de 10 minutes', async () => {
    await h.owner.query(`UPDATE session SET mfa_verified_at = now() - interval '11 minutes'`);
    const refused = await manager.post('/v1/admin/price-changes', change());
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('mfa_required');
    // La lecture ordinaire reste ouverte.
    expect((await manager.get('/v1/admin/products')).status).toBe(200);
  });

  it('passe avec un second facteur récent', async () => {
    await h.owner.query('UPDATE session SET mfa_verified_at = now()');
    expect((await manager.post('/v1/admin/price-changes', change())).status).toBe(201);
  });
});
