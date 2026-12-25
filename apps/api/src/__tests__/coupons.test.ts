import { randomUUID } from 'node:crypto';
import { createDb } from '@fanours/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CouponsService } from '../modules/coupons/coupons.service.js';
import { dataOf, draftProduct, idOf, staff } from './catalog-support.js';
import { Client, startHarness, userIdOf, type Harness } from './support.js';

let h: Harness;
let requester: Client;
let approver: Client;
let item: Awaited<ReturnType<typeof draftProduct>>;

const coupon = (over: Record<string, unknown> = {}) => ({
  action: 'create_coupon',
  code: 'essai10',
  kind: 'percent',
  percentBps: 1000,
  ...over,
});

async function change(body: unknown): Promise<number> {
  const requested = await requester.post('/v1/admin/price-changes', body);
  expect(requested.status).toBe(201);
  const id = idOf(requested);
  await approver.post(`/v1/admin/price-changes/${id}/approve`);
  return (await requester.post(`/v1/admin/price-changes/${id}/execute`)).status;
}

const validate = async (code: string, quantity = 6, currency = 'EUR') =>
  new Client(h).post('/v1/coupons/validate', {
    code,
    currency,
    lines: [{ productId: item.id, variantId: item.variantId, quantity }],
  });
const answer = async (...args: Parameters<typeof validate>) =>
  dataOf<{ valid: boolean; reason: string | null; discountMinor: number }>(await validate(...args));

beforeAll(async () => {
  h = await startHarness();
  requester = await staff(h, 'promo-a@example.test', 'catalog_manager');
  approver = await staff(h, 'promo-b@example.test', 'catalog_manager');
  item = await draftProduct(requester, 'PROMO-1');
  await change({
    action: 'replace_tiers',
    productId: item.id,
    variantId: null,
    channel: 'wholesale',
    currency: 'EUR',
    tiers: [{ minQty: 6, maxQty: null, unitAmountMinor: 1000 }],
  });
  await requester.post(`/v1/admin/products/${item.id}/status`, { status: 'published' });
});
afterAll(async () => {
  await h.stop();
});

describe('codes promo', () => {
  it('se crée à deux et calcule la remise sur le sous-total du serveur', async () => {
    expect((await answer('ESSAI10')).valid).toBe(false);
    expect(await change(coupon())).toBe(201);
    expect(await answer(' essai10 ')).toMatchObject({ valid: true, discountMinor: 600 });
  });

  it('refuse un montant fourni par le navigateur', async () => {
    const forged = await new Client(h).post('/v1/coupons/validate', {
      code: 'ESSAI10',
      amount: 1,
      lines: [],
    });
    expect(forged.status).toBe(400);
  });

  it('plafonne un montant fixe, exige le minimum et la bonne devise', async () => {
    const fixed = { kind: 'fixed', percentBps: null, amountMinor: 10_000, currency: 'EUR' };
    await change(coupon({ ...fixed, code: 'FIXE', minAmountMinor: 7000 }));
    expect(await answer('FIXE', 6)).toMatchObject({ valid: false, reason: 'below_minimum' });
    expect(await answer('FIXE', 12)).toMatchObject({ valid: true, discountMinor: 10_000 });
    await change(coupon({ ...fixed, code: 'GROS', amountMinor: 1_000_000 }));
    expect(await answer('GROS', 6)).toMatchObject({ discountMinor: 6000 });
  });

  it('répond pareil pour un code inconnu, expiré ou pas encore actif', async () => {
    await change(coupon({ code: 'PASSE', endsAt: '2020-01-01T00:00:00.000Z' }));
    await change(coupon({ code: 'FUTUR', startsAt: '2999-01-01T00:00:00.000Z' }));
    for (const code of ['PASSE', 'FUTUR', 'INCONNU']) {
      expect(await answer(code), code).toMatchObject({ valid: false, reason: 'invalid' });
    }
  });

  it('consomme une fois par commande, respecte la limite et rend l’usage', async () => {
    await change(coupon({ code: 'UNIQUE', maxRedemptions: 1 }));
    const userId = await userIdOf(h, 'promo-a@example.test');
    const db = createDb(h.appPool);
    const service = new CouponsService({ db } as never);
    const order = async () => {
      const id = randomUUID();
      await h.owner.query(
        `INSERT INTO orders (id, number, user_id, currency, total_amount, idempotency_key,
           incoterm, sales_mode, destination_country, snapshot)
         VALUES ($1::uuid, $1::text, $2, 'EUR', 10, $1::text, 'DAP', 'wholesale', 'FR', '{}')`,
        [id, userId],
      );
      return id;
    };
    const redeem = (orderId: string) =>
      db.transaction((tx) =>
        service.redeem(tx, {
          code: 'UNIQUE',
          orderId,
          userId,
          subtotalMinor: 6000,
          currency: 'EUR',
        }),
      );
    const orders = [await order(), await order()];
    const results = await Promise.all(orders.map(redeem));
    expect(results.filter((r) => r.valid)).toHaveLength(1);
    const winner = orders[results.findIndex((r) => r.valid)]!;
    expect(await redeem(winner)).toMatchObject({ valid: true, discountMinor: 600 });
    expect(await db.transaction((tx) => service.release(tx, winner))).toBe(true);
    expect(await db.transaction((tx) => service.release(tx, winner))).toBe(false);
    expect(await answer('UNIQUE')).toMatchObject({ valid: true });
  });

  it('liste, modifie à deux, refuse une version périmée et désactive seul', async () => {
    const listed = dataOf<{ items: { id: string; revision: number }[]; total: number }>(
      await requester.get('/v1/admin/coupons?search=essai'),
    );
    expect(listed.total).toBe(1);
    const { id, revision } = listed.items[0]!;
    const update = (percentBps: number) => ({
      ...coupon({ percentBps }),
      action: 'update_coupon',
      couponId: id,
      expectedRevision: revision,
      isActive: true,
    });
    expect(await change(update(2000))).toBe(201);
    expect(await change(update(3000))).toBe(409);
    expect(await answer('ESSAI10')).toMatchObject({ discountMinor: 1200 });
    expect((await requester.post(`/v1/admin/coupons/${id}/disable`)).status).toBe(201);
    expect(await answer('ESSAI10')).toMatchObject({ valid: false });
    const audit = await h.owner.query(`SELECT 1 FROM audit_log WHERE action = 'coupon.disabled'`);
    expect(audit.rowCount).toBe(1);
  });

  it('interdit en base de créer ou de réactiver sans approbation', async () => {
    await expect(
      h.appPool.query(
        `INSERT INTO coupon (code, kind, percent_bps) VALUES ('DIRECT', 'percent', 9000)`,
      ),
    ).rejects.toThrow(/sans approbation/);
    await expect(h.appPool.query(`UPDATE coupon SET is_active = true`)).rejects.toThrow(
      /sans approbation/,
    );
  });

  it('publie un taux indicatif et sert le dernier connu', async () => {
    const publish = (rate: string, asOf: string) =>
      requester.post('/v1/admin/fx-rates', { quote: 'XAF', rate, asOf, source: 'Essai' });
    expect((await publish('600', '2025-01-01T00:00:00.000Z')).status).toBe(201);
    expect((await publish('650', '2026-01-01T00:00:00.000Z')).status).toBe(201);
    expect((await publish('999', '2999-01-01T00:00:00.000Z')).status).toBe(201);
    expect((await publish('650', '2026-01-01T00:00:00.000Z')).status).toBe(409);
    expect((await publish('0', '2026-02-01T00:00:00.000Z')).status).toBe(400);
    const rates = dataOf<{ indicative: boolean; rates: { currency: string; rate: string }[] }>(
      await new Client(h).get('/v1/fx-rates'),
    );
    expect(rates.indicative).toBe(true);
    expect(rates.rates).toMatchObject([{ currency: 'XAF', rate: '650.0000000000' }]);
  });
});
