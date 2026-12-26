import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dataOf, draftProduct, idOf, staff } from './catalog-support.js';
import { startHarness, type Client, type Harness } from './support.js';

let h: Harness;
let logistics: Client;
let marketing: Client;
let variantId: string;
let warehouseId: string;
let itemId: string;

interface Level {
  id: string;
  onHand: number;
  available: number;
  low: boolean;
}

const adjust = (delta: number) =>
  logistics.post('/v1/admin/stock/adjustments', {
    variantId,
    warehouseId,
    delta,
    reason: 'réception',
    idempotencyKey: randomUUID(),
  });

const levels = async (filter = '') =>
  dataOf<{ items: Level[] }>(await logistics.get(`/v1/admin/stock/levels${filter}`)).items;

beforeAll(async () => {
  h = await startHarness();
  const manager = await staff(h, 'sa-cat@example.test', 'catalog_manager');
  logistics = await staff(h, 'sa-log@example.test', 'logistics_operator');
  marketing = await staff(h, 'sa-mk@example.test', 'marketing_manager');
  variantId = (await draftProduct(manager, 'INV-1')).variantId;
  warehouseId = idOf(
    await logistics.post('/v1/admin/warehouses', { code: 'GZ-9', name: 'Essai', country: 'CN' }),
  );
  await adjust(10);
  itemId = (await levels('?q=INV-1'))[0]!.id;
});
afterAll(async () => {
  await h.stop();
});

describe('back-office du stock', () => {
  it('signale un disponible passé sous le seuil', async () => {
    expect(await levels('?low=true')).toHaveLength(0);
    const saved = await logistics.call('PUT', `/v1/admin/stock/items/${itemId}/thresholds`, {
      safetyStock: 2,
      reorderPoint: 8,
    });
    expect(saved.status).toBe(200);
    expect((await levels('?low=true'))[0]).toMatchObject({ available: 8, low: true });
    expect((await marketing.get('/v1/admin/stock/levels')).status).toBe(403);
  });

  it('garde l’écart d’inventaire sans toucher au stock', async () => {
    const start = await logistics.post('/v1/admin/stock/counts', { warehouseId });
    expect(start.status).toBe(201);
    expect((await logistics.post('/v1/admin/stock/counts', { warehouseId })).status).toBe(409);
    const id = idOf(start);
    const line = { itemId, counted: 7 };
    expect((await logistics.call('PUT', `/v1/admin/stock/counts/${id}/lines`, line)).status).toBe(
      200,
    );
    expect((await logistics.post(`/v1/admin/stock/counts/${id}/close`)).status).toBe(201);
    expect((await logistics.call('PUT', `/v1/admin/stock/counts/${id}/lines`, line)).status).toBe(
      409,
    );
    const closed = dataOf<{ lines: { expected: number; counted: number }[] }>(
      await logistics.get(`/v1/admin/stock/counts/${id}`),
    );
    expect(closed.lines).toMatchObject([{ expected: 10, counted: 7 }]);
    expect((await levels('?q=INV-1'))[0]!.onHand).toBe(10);
  });

  it('exige un second facteur récent pour une correction massive', async () => {
    await h.owner.query(`UPDATE session SET mfa_verified_at = now() - interval '11 minutes'`);
    expect((await adjust(1001)).status).toBe(403);
    expect((await adjust(5)).status).toBe(201);
  });

  it('cumule les corrections d’un article avant de juger qu’elles sont massives', async () => {
    expect((await adjust(600)).status).toBe(201);
    expect((await adjust(-500)).status).toBe(403);
    expect((await levels('?q=INV-1'))[0]!.onHand).toBe(615);
  });
});
