import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, expireReservations } from '@fanours/db';
import { StockService } from '../modules/stock/stock.service.js';
import { dataOf, draftProduct, idOf, staff } from './catalog-support.js';
import { startHarness, userIdOf, type Client, type Harness } from './support.js';

let h: Harness;
let logistics: Client;
let stock: StockService;
let variantId: string;
let warehouseId: string;
let cartId: string;
let userId: string;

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
    userId,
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
  userId = await userIdOf(h, 'stock-cat@example.test');
  const cart = await h.owner.query<{ id: string }>(
    `INSERT INTO cart (user_id, currency) VALUES ($1, 'EUR') RETURNING id`,
    [userId],
  );
  cartId = cart.rows[0]!.id;
  await h.owner.query(
    `UPDATE product SET status = 'published', moq = 1, order_multiple = 1 WHERE sku = 'PAD-1'`,
  );
  await h.owner.query(
    `INSERT INTO cart_item (cart_id, variant_id, qty, idempotency_key) VALUES ($1, $2, 100, 'pad')`,
    [cartId, variantId],
  );
});
afterAll(async () => {
  await h.stop();
});
beforeEach(async () => {
  await h.owner.query(
    'TRUNCATE inventory_movement, stock_reservation, stock_count_line, inventory_item',
  );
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
      [1, 2].map(() => stock.release(first.reservationId, cartId, 'test')),
    );
    expect(releases.filter(Boolean)).toHaveLength(1);
    expect(await stock.convert(second.reservationId, cartId, 'test')).toBe(true);
    expect(await stock.release(second.reservationId, cartId, 'test')).toBe(false);
    expect(await levels()).toEqual({ on_hand: 8, reserved: 0 });
  });

  it('récupère une réservation expirée et refuse de la convertir', async () => {
    await adjust(1);
    const held = await reserve(1, randomUUID(), 1);
    if (!held.reserved) throw new Error('réservation refusée');
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect(await stock.convert(held.reservationId, cartId, 'test')).toBe(false);
    expect((await reserve(1)).reserved).toBe(true);
    expect(await levels()).toEqual({ on_hand: 1, reserved: 1 });
    expect(await expireReservations(createDb(h.appPool), 'test')).toBe(0);
  });

  it('ne libère ni ne convertit la réservation d’un autre panier', async () => {
    await adjust(5);
    const held = await reserve(2);
    if (!held.reserved) throw new Error('réservation refusée');
    const other = randomUUID();
    expect(await stock.release(held.reservationId, other, 'test')).toBe(false);
    expect(await stock.convert(held.reservationId, other, 'test')).toBe(false);
    expect(await levels()).toEqual({ on_hand: 5, reserved: 2 });
  });

  it('refuse un panier d’autrui, un produit retiré, un minimum non atteint et l’excès', async () => {
    await adjust(500);
    const attempt = (input: Partial<Parameters<StockService['reserve']>[0]>) =>
      stock.reserve({
        cartId,
        userId,
        variantId,
        quantity: 10,
        idempotencyKey: randomUUID(),
        correlationId: 'test',
        ...input,
      });
    await expect(attempt({ userId: randomUUID() })).rejects.toThrow('not_found');
    await expect(attempt({ cartId: randomUUID() })).rejects.toThrow('not_found');
    await expect(attempt({ quantity: 101 })).rejects.toThrow('validation_failed');
    await attempt({ quantity: 60 });
    // La somme des réservations ne dépasse pas la ligne du panier.
    await expect(attempt({ quantity: 41 })).rejects.toThrow('validation_failed');
    await h.owner.query(`UPDATE product SET moq = 200 WHERE sku = 'PAD-1'`);
    await expect(attempt({})).rejects.toThrow('validation_failed');
    await h.owner.query(`UPDATE product SET moq = 1, status = 'suspended' WHERE sku = 'PAD-1'`);
    await expect(attempt({})).rejects.toThrow('not_found');
    await h.owner.query(`UPDATE product SET status = 'published' WHERE sku = 'PAD-1'`);
    expect(await levels()).toEqual({ on_hand: 500, reserved: 60 });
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
