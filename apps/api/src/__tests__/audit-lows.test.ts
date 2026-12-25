import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, purgeGuestCarts, seedDemoCatalog } from '@fanours/db';
import { dataOf, staff } from './catalog-support.js';
import {
  Client,
  PASSWORD,
  registerVerified,
  startHarness,
  userIdOf,
  type Harness,
} from './support.js';

let h: Harness;
let variantId: string;
let productId: string;

async function buyer(name: string): Promise<Client> {
  const client = await registerVerified(h, `${name}@example.test`);
  await client.post('/v1/auth/signin', { email: `${name}@example.test`, password: PASSWORD });
  return client;
}

const address = {
  recipient: 'Cliente d’essai',
  line1: '1 rue Fictive',
  city: 'Ville',
  country: 'ZZ',
  phone: '+000 000 000',
};

async function input(client: Client, couponCode: string | null = null) {
  await client.post('/v1/cart/lines', { variantId, quantity: 24 });
  const quote = dataOf<{ totalMinor: number; coupon: string | null }>(
    await client.post('/v1/checkout/quote', { country: 'ZZ', couponCode }),
  );
  return {
    quote,
    body: {
      idempotencyKey: randomUUID(),
      shippingAddress: address,
      couponCode,
      acceptTerms: true,
      acknowledgeDeliveryCharges: true,
      expectedTotalMinor: quote.totalMinor,
    },
  };
}

beforeAll(async () => {
  h = await startHarness();
  const { rows } = await h.owner.query<{ name: string }>('SELECT current_database() AS name');
  await h.owner.query(`ALTER DATABASE "${rows[0]!.name}" SET fanours.local_database = 'on'`);
  const url = h.owner.options.connectionString!;
  await seedDemoCatalog(url, { APP_ENV: 'local', DATABASE_URL: url, DATABASE_MIGRATION_URL: url });
  const found = await h.owner.query<{ id: string; product_id: string }>(
    `SELECT id, product_id FROM product_variant WHERE sku = 'DEMO-TASSE-STD'`,
  );
  variantId = found.rows[0]!.id;
  productId = found.rows[0]!.product_id;
  await h.owner.query(
    `INSERT INTO coupon (code, kind, percent_bps) VALUES ('ESSAI10', 'percent', 1000)`,
  );
});
afterAll(async () => {
  await h.stop();
});

describe('codes promo par compte', () => {
  it('n’accepte qu’un usage actif par compte', async () => {
    const client = await buyer('deuxfois');
    const first = await input(client, 'ESSAI10');
    expect(first.quote.coupon).toBe('applied');
    expect((await client.post('/v1/orders', first.body)).status).toBe(201);

    const again = await input(client, 'ESSAI10');
    expect(again.quote.coupon).toBe('invalid');
    expect((await client.post('/v1/orders', again.body)).status).toBe(409);

    const other = await input(await buyer('autre'), 'ESSAI10');
    expect(other.quote.coupon).toBe('applied');
  });
});

describe('commande', () => {
  it('rend la même commande à deux envois simultanés', async () => {
    const client = await buyer('double');
    const { body } = await input(client);
    const replies = await Promise.all([
      client.post('/v1/orders', body),
      client.post('/v1/orders', body),
    ]);
    expect(replies.map((reply) => reply.status)).toEqual([201, 201]);
    expect(dataOf(replies[0])).toEqual(dataOf(replies[1]));
  });
});

describe('demandes de devis', () => {
  it('s’arrêtent à dix par jour et par compte, rejeu compris', async () => {
    const client = await buyer('devis');
    await client.post('/v1/cart/lines', { variantId, quantity: 24 });
    const ask = (idempotencyKey: string) =>
      client.post('/v1/quote-requests', { idempotencyKey, shippingAddress: address });
    const first = randomUUID();
    expect((await ask(first)).status).toBe(201);
    for (let n = 1; n < 10; n += 1) expect((await ask(randomUUID())).status).toBe(201);
    expect((await ask(randomUUID())).status).toBe(429);
    expect((await ask(first)).status).toBe(201);
  });
});

describe('paniers invités', () => {
  it('sont purgés après 30 jours sans activité', async () => {
    const guest = new Client(h);
    await guest.post('/v1/cart/lines', { variantId, quantity: 24 });
    const count = async () =>
      (await h.owner.query('SELECT 1 FROM cart WHERE user_id IS NULL')).rowCount;
    const db = createDb(h.appPool);
    expect(await purgeGuestCarts(db)).toBe(0);
    await h.owner.query(`UPDATE cart SET updated_at = now() - interval '31 days'`);
    const before = await count();
    expect(before).toBeGreaterThan(0);
    expect(await purgeGuestCarts(db)).toBe(before);
    expect(await count()).toBe(0);
    expect((await h.owner.query('SELECT 1 FROM cart')).rowCount).toBeGreaterThan(0);
  });
});

describe('fermeture d’un prix', () => {
  it('date la fin à maintenant, quoi que demande l’application', async () => {
    await staff(h, 'prix-x@example.test', 'catalog_manager');
    await staff(h, 'prix-y@example.test', 'catalog_manager');
    const client = await h.appPool.connect();
    try {
      await client.query('BEGIN');
      const payload = {
        action: 'replace_tiers',
        productId,
        variantId: null,
        channel: 'wholesale',
        currency: 'EUR',
      };
      const approval = (
        await client.query<{ id: string }>(
          `INSERT INTO admin_action_approval
             (kind, payload, payload_hash, requested_by, correlation_id, expires_at)
           VALUES ('price_tier_change', $1, repeat('a', 64), $2, 'essai', now() + interval '1 hour')
           RETURNING id`,
          [payload, await userIdOf(h, 'prix-x@example.test')],
        )
      ).rows[0]!.id;
      await client.query(
        `UPDATE admin_action_approval SET approval_status = 'approved', approved_by = $2
          WHERE id = $1`,
        [approval, await userIdOf(h, 'prix-y@example.test')],
      );
      await client.query(
        `UPDATE admin_action_approval SET approval_status = 'executed', execution_ref = 'essai'
          WHERE id = $1`,
        [approval],
      );
      const closed = await client.query<{ now: boolean }>(
        `UPDATE price_tier SET valid_to = '2999-01-01', closed_approval_id = $2
          WHERE product_id = $1 AND channel = 'wholesale' AND currency = 'EUR' AND valid_to IS NULL
        RETURNING valid_to <= clock_timestamp() AS now`,
        [productId, approval],
      );
      expect(closed.rows.length).toBeGreaterThan(0);
      expect(closed.rows.every((row) => row.now)).toBe(true);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });
});
