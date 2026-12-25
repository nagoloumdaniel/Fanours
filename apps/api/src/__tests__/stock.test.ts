import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, expireReservations } from '@fanours/db';
import { StockService } from '../modules/stock/stock.service.js';
import { dataOf, draftProduct, idOf, staff } from './catalog-support.js';
import { startHarness, type Client, type Harness } from './support.js';

let h: Harness;
let logistics: Client;
let stock: StockService;
let variantId: string;
let warehouseId: string;
let cartId: string;

const adjust = (delta: number, idempotencyKey: string = randomUUID()) =>
  logistics.post('/v1/admin/stock/adjustments', {
    variantId,
    warehouseId,
    delta,
    reason: 'inventaire',
    idempotencyKey,
  });

const reserve = (quantity: number, idempotencyKey: string = randomUUID(), ttlSeconds?: number) =>
  stock.reserve({
    cartId,
    variantId,
    quantity,
    idempotencyKey,
    correlationId: 'test',
    ...(ttlSeconds === undefined ? {} : { ttlSeconds }),
  });

const levels = async () =>
  (
    await h.owner.query<{ on_hand: number; reserved: number }>(
      'SELECT on_hand, reserved FROM inventory_item WHERE variant_id = $1',
      [variantId],
    )
  ).rows[0];

beforeAll(async () => {
  h = await startHarness();
  const manager = await staff(h, 'stock-cat@example.test', 'catalog_manager');
  logistics = await staff(h, 'stock-log@example.test', 'logistics_operator');
  stock = h.app.get(StockService);
  variantId = (await draftProduct(manager, 'PAD-1')).variantId;
  warehouseId = idOf(
    await logistics.post('/v1/admin/warehouses', { code: 'GZ-1', name: 'Essai', country: 'CN' }),
  );
  const cart = await h.owner.query<{ id: string }>(
    `INSERT INTO cart (currency) VALUES ('EUR') RETURNING id`,
  );
  cartId = cart.rows[0]!.id;
});
afterAll(async () => {
  await h.stop();
});
beforeEach(async () => {
  await h.owner.query('TRUNCATE inventory_movement, stock_reservation, inventory_item');
});

describe('stock et réservations', () => {
  it('ne vend la dernière unité qu’une fois', async () => {
    await adjust(1);
    const results = await Promise.all(Array.from({ length: 12 }, () => reserve(1)));
    expect(results.filter((r) => r.reserved)).toHaveLength(1);
    expect(await levels()).toEqual({ on_hand: 1, reserved: 1 });
  });

  it('ne réserve qu’une fois une soumission répétée en parallèle', async () => {
    await adjust(10);
    const key = randomUUID();
    const results = await Promise.all([reserve(4, key), reserve(4, key)]);
    expect(new Set(results.map((r) => r.reserved && r.reservationId)).size).toBe(1);
    expect(await levels()).toEqual({ on_hand: 10, reserved: 4 });
    await expect(reserve(5, key)).rejects.toThrow('conflict');
  });

  it('libère ou convertit une seule fois', async () => {
    await adjust(10);
    const first = await reserve(3);
    const second = await reserve(2);
    if (!first.reserved || !second.reserved) throw new Error('réservation refusée');
    const releases = await Promise.all(
      [1, 2].map(() => stock.release(first.reservationId, 'test')),
    );
    expect(releases.filter(Boolean)).toHaveLength(1);
    expect(await stock.convert(second.reservationId, 'test')).toBe(true);
    expect(await stock.release(second.reservationId, 'test')).toBe(false);
    expect(await levels()).toEqual({ on_hand: 8, reserved: 0 });
  });

  it('récupère une réservation expirée et refuse de la convertir', async () => {
    await adjust(1);
    const held = await reserve(1, randomUUID(), 1);
    if (!held.reserved) throw new Error('réservation refusée');
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect(await stock.convert(held.reservationId, 'test')).toBe(false);
    expect((await reserve(1)).reserved).toBe(true);
    expect(await levels()).toEqual({ on_hand: 1, reserved: 1 });
    expect(await expireReservations(createDb(h.appPool), 'test')).toBe(0);
  });

  it('refuse le rejeu d’un ajustement et un stock sous les réservations, avec audit', async () => {
    const key = randomUUID();
    expect((await adjust(5, key)).status).toBe(201);
    expect((await adjust(5, key)).status).toBe(409);
    await reserve(4);
    expect((await adjust(-3)).status).toBe(409);
    expect(await levels()).toEqual({ on_hand: 5, reserved: 4 });
    const shown = await logistics.get(`/v1/admin/stock?variantId=${variantId}`);
    expect(dataOf<{ available: number }>(shown).available).toBe(1);
    const audit = await h.owner.query<{ metadata: { after: number } }>(
      `SELECT metadata FROM audit_log WHERE action = 'stock.adjusted' ORDER BY id DESC LIMIT 1`,
    );
    expect(audit.rows[0]?.metadata.after).toBe(5);
  });
});
