import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, expireOrders, seedDemoCatalog } from '@fanours/db';
import { prorate } from '../modules/checkout/checkout.service.js';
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
let mug: { productId: string; variantId: string };

interface Line {
  id: string;
  quantity: number;
  issue: string | null;
  totalAmountMinor: number;
}
interface Cart {
  lines: Line[];
  subtotalMinor: number;
  checkoutReady: boolean;
  notices: string[];
}
interface Quote {
  status: string;
  reasons: string[];
  subtotalMinor: number;
  discountMinor: number;
  coupon: string | null;
  chargesCollectedMinor: number;
  dueOnDeliveryMinor: number;
  totalMinor: number | null;
  shipping: { amountMinor: number } | null;
}

const address = (country: string) => ({
  recipient: 'Cliente d’essai',
  line1: '1 rue Fictive',
  city: 'Ville',
  country,
  phone: '+000 000 000',
});

/** Connecté, avec 24 tasses au panier. */
async function buyer(name: string): Promise<Client> {
  const client = await registerVerified(h, `${name}@example.test`);
  await client.post('/v1/auth/signin', { email: `${name}@example.test`, password: PASSWORD });
  const added = await client.post('/v1/cart/lines', { variantId: mug.variantId, quantity: 24 });
  expect(added.status).toBe(201);
  return client;
}

const quoteFor = async (client: Client, country: string, couponCode: string | null = null) =>
  dataOf<Quote>(await client.post('/v1/checkout/quote', { country, couponCode }));

const order = (client: Client, total: number, extra: Record<string, unknown> = {}) =>
  client.post('/v1/orders', {
    idempotencyKey: randomUUID(),
    shippingAddress: address('ZZ'),
    acceptTerms: true,
    acknowledgeDeliveryCharges: true,
    expectedTotalMinor: total,
    ...extra,
  });

const stockOf = async () =>
  (
    await h.owner.query<{ reserved: number }>(
      'SELECT reserved FROM inventory_item WHERE variant_id = $1',
      [mug.variantId],
    )
  ).rows[0]!.reserved;

/** Catalogue et coupon fictifs, dans la base du banc `h`. */
async function seedShop() {
  const { rows } = await h.owner.query<{ name: string }>('SELECT current_database() AS name');
  await h.owner.query(`ALTER DATABASE "${rows[0]!.name}" SET fanours.local_database = 'on'`);
  const url = h.owner.options.connectionString!;
  await seedDemoCatalog(url, {
    APP_ENV: 'local',
    DATABASE_URL: url,
    DATABASE_MIGRATION_URL: url,
  });
  const found = await h.owner.query<{ product_id: string; variant_id: string }>(
    `SELECT product_id, id AS variant_id FROM product_variant WHERE sku = 'DEMO-TASSE-STD'`,
  );
  mug = { productId: found.rows[0]!.product_id, variantId: found.rows[0]!.variant_id };
  await h.owner.query(
    `INSERT INTO coupon (code, kind, percent_bps, max_redemptions) VALUES ('ESSAI10', 'percent', 1000, 5)`,
  );
}

beforeAll(async () => {
  h = await startHarness();
  await seedShop();
});
afterAll(async () => {
  await h.stop();
});

describe('panier', () => {
  it('garde le panier d’un invité, ajuste au minimum et le cache aux autres', async () => {
    const guest = new Client(h);
    const added = await guest.post('/v1/cart/lines', { variantId: mug.variantId, quantity: 5 });
    expect(added.status).toBe(201);
    expect(added.headers.getSetCookie()[0]).toMatch(/fanours_cart=.*HttpOnly.*SameSite=Lax/);
    const cart = dataOf<Cart>(added);
    expect(cart.notices).toEqual(['quantity_adjusted']);
    expect(cart.lines[0]).toMatchObject({ quantity: 24, totalAmountMinor: 5760, issue: null });

    const stranger = new Client(h);
    await stranger.post('/v1/cart/lines', { variantId: mug.variantId, quantity: 24 });
    const stolen = await stranger.call('PATCH', `/v1/cart/lines/${cart.lines[0]!.id}`, {
      quantity: 48,
    });
    expect(stolen.status).toBe(404);
    expect((await stranger.call('DELETE', `/v1/cart/lines/${cart.lines[0]!.id}`)).status).toBe(404);
    const anonymous = await new Client(h).get('/v1/cart');
    expect(dataOf<Cart>(anonymous).lines).toEqual([]);
  });

  it('fusionne à la connexion sans additionner les quantités', async () => {
    const guest = new Client(h);
    await guest.post('/v1/cart/lines', { variantId: mug.variantId, quantity: 48 });
    const client = await buyer('fusion');
    const merged = await client.get('/v1/cart', {
      cookie: `${client.cookie}; ${guest.cookie}`,
    });
    const cart = dataOf<Cart>(merged);
    expect(cart.lines.map((line) => line.quantity)).toEqual([48]);
    expect(cart.notices).toContain('merged');
  });

  it('exige le jeton CSRF d’un compte connecté', async () => {
    const client = await buyer('csrf-panier');
    const refused = await client.post(
      '/v1/cart/lines',
      { variantId: mug.variantId, quantity: 24 },
      { 'x-csrf-token': undefined },
    );
    expect(refused.status).toBe(403);
  });
});

describe('checkout et commande', () => {
  it('ne donne aucun total ferme sans règle validée, mais enregistre une demande de devis', async () => {
    const client = await buyer('devis');
    const quote = await quoteFor(client, 'FR');
    expect(quote).toMatchObject({ status: 'quote_only', totalMinor: null });
    expect((await order(client, 0, { shippingAddress: address('FR') })).status).toBe(409);
    const body = { idempotencyKey: randomUUID(), shippingAddress: address('FR') };
    const first = await client.post('/v1/quote-requests', body);
    const again = await client.post('/v1/quote-requests', body);
    expect(dataOf<{ number: string }>(first).number).toMatch(/^DV-\d{4}-\d{6}$/);
    expect(dataOf<{ id: string }>(again).id).toBe(dataOf<{ id: string }>(first).id);
    expect(await stockOf()).toBe(0);
  });

  it('recalcule tout, confirme les frais à l’arrivée et crée la commande une seule fois', async () => {
    const client = await buyer('commande');
    const quote = await quoteFor(client, 'ZZ', 'ESSAI10');
    // 24 × 2,40 ; 10 % ; 40 + 4 kg × 1,50 ; droits et TVA à l'arrivée (DAP).
    expect(quote).toMatchObject({
      status: 'orderable',
      subtotalMinor: 5760,
      discountMinor: 576,
      coupon: 'applied',
      shipping: { amountMinor: 4600 },
      chargesCollectedMinor: 0,
      totalMinor: 9784,
    });
    expect(quote.dueOnDeliveryMinor).toBeGreaterThan(0);

    const extra = { couponCode: 'ESSAI10' };
    expect((await order(client, 1, extra)).status).toBe(409);
    expect(
      (await order(client, 9784, { ...extra, acknowledgeDeliveryCharges: false })).status,
    ).toBe(400);
    expect((await order(client, 9784, { ...extra, acceptTerms: false })).status).toBe(400);

    const key = randomUUID();
    const [first, second] = await Promise.all(
      [1, 2].map(() => order(client, 9784, { ...extra, idempotencyKey: key })),
    );
    expect([first!.status, second!.status]).toEqual([201, 201]);
    const made = dataOf<{ id: string; number: string }>(first!);
    expect(dataOf<{ id: string }>(second!).id).toBe(made.id);
    expect(made.number).toMatch(/^FO-\d{4}-\d{6}$/);
    expect(await stockOf()).toBe(24);
    expect(dataOf<Cart>(await client.get('/v1/cart')).lines).toEqual([]);

    const detail = dataOf<{ status: string; totalMinor: number; lines: unknown[] }>(
      await client.get(`/v1/orders/${made.id}`),
    );
    expect(detail).toMatchObject({ status: 'pending_payment', totalMinor: 9784 });
    const used = await h.owner.query<{ redeemed_count: number }>(
      `SELECT redeemed_count FROM coupon WHERE code = 'ESSAI10'`,
    );
    expect(used.rows[0]!.redeemed_count).toBe(1);

    // L'estimation gardée : horodatage, texte présenté, version et source des règles.
    const { rows } = await h.owner.query<{
      snapshot: { estimate: { texts: string[] }; charges: { source: { url: string } }[] };
    }>('SELECT snapshot FROM orders WHERE id = $1', [made.id]);
    expect(rows[0]!.snapshot.estimate.texts).toHaveLength(2);
    expect(rows[0]!.snapshot.charges[0]!.source.url).toMatch(/^https:/);

    const other = await buyer('intrus');
    expect((await other.get(`/v1/orders/${made.id}`)).status).toBe(404);
    expect(dataOf<{ orders: unknown[] }>(await other.get('/v1/orders')).orders).toEqual([]);

    // Jamais payée : le worker la passe en échec et rend le stock et le coupon.
    await h.owner.query(`UPDATE orders SET placed_at = now() - interval '2 hours'`);
    expect(await expireOrders(createDb(h.appPool), 'test')).toBe(1);
    expect(await expireOrders(createDb(h.appPool), 'test')).toBe(0);
    expect(await stockOf()).toBe(0);
    const after = await h.owner.query<{ redeemed_count: number; status: string }>(
      `SELECT c.redeemed_count, o.status FROM coupon c, orders o WHERE c.code = 'ESSAI10'`,
    );
    expect(after.rows[0]).toEqual({ redeemed_count: 0, status: 'payment_failed' });
  });

  it('refuse de commander sans compte', async () => {
    const guest = new Client(h);
    await guest.post('/v1/cart/lines', { variantId: mug.variantId, quantity: 24 });
    expect((await guest.post('/v1/checkout/quote', { country: 'ZZ' })).status).toBe(401);
  });

  it('ne survend pas quand deux comptes commandent le même stock', async () => {
    await h.owner.query('UPDATE inventory_item SET on_hand = 30 WHERE variant_id = $1', [
      mug.variantId,
    ]);
    const clients = [await buyer('course-a'), await buyer('course-b')];
    const totals = await Promise.all(clients.map((client) => quoteFor(client, 'ZZ')));
    const replies = await Promise.all(
      clients.map((client, i) => order(client, totals[i]!.totalMinor!)),
    );
    expect(replies.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await stockOf()).toBe(24);
  });
});

describe('adresses', () => {
  it('ne montre ni ne modifie l’adresse d’un autre compte', async () => {
    const owner = await buyer('adresse-a');
    const other = await buyer('adresse-b');
    const body = { ...address('ZZ'), kind: 'billing', isDefault: true };
    const made = dataOf<{ id: string }>(await owner.post('/v1/addresses', body));
    expect((await other.call('PATCH', `/v1/addresses/${made.id}`, body)).status).toBe(404);
    expect((await other.call('DELETE', `/v1/addresses/${made.id}`)).status).toBe(404);
    const listed = await other.get('/v1/addresses');
    expect(dataOf<{ addresses: unknown[] }>(listed).addresses).toEqual([]);
    expect((await owner.call('DELETE', `/v1/addresses/${made.id}`)).status).toBe(200);
  });
});

describe('garde-fous de la base', () => {
  it('interdit de réécrire une commande ou un événement de paiement', async () => {
    await h.owner.query(
      `INSERT INTO payment_event (provider, provider_event_id, type, raw_payload, signature_valid)
       VALUES ('essai', 'evt-1', 'x', '{}', true)`,
    );
    const app = (sql: string) => h.appPool.query(sql);
    await expect(app(`UPDATE payment_event SET raw_payload = '{"a":1}'`)).rejects.toThrow();
    await expect(app('DELETE FROM payment_event')).rejects.toThrow();
    await expect(h.owner.query(`UPDATE payment_event SET type = 'y'`)).rejects.toThrow('immuable');
    await app(`UPDATE payment_event SET processed_at = now(), processing_result = 'ok'`);
    await expect(app(`UPDATE payment_event SET processing_result = 'autre'`)).rejects.toThrow();
    await expect(app(`UPDATE orders SET total_amount = 0`)).rejects.toThrow();
    await expect(app(`UPDATE orders SET snapshot = '{}'`)).rejects.toThrow();
  });

  it('refuse une ligne différente du contenu approuvé (prix, coupon, règle)', async () => {
    await staff(h, 'bind-a@example.test', 'super_admin');
    await staff(h, 'bind-b@example.test', 'super_admin');
    const requester = await userIdOf(h, 'bind-a@example.test');
    const approver = await userIdOf(h, 'bind-b@example.test');

    async function attempt(kind: string, payload: object, sql: string, values: unknown[] = []) {
      const { rows } = await h.owner.query<{ id: string }>(
        `INSERT INTO admin_action_approval
           (kind, payload, payload_hash, requested_by, correlation_id, expires_at)
         VALUES ($1, $2, $3, $4, 'test', now() + interval '1 hour') RETURNING id`,
        [kind, JSON.stringify(payload), randomBytes(32).toString('hex'), requester],
      );
      const id = rows[0]!.id;
      await h.owner.query(
        `UPDATE admin_action_approval SET approval_status = 'approved', approved_by = $2 WHERE id = $1`,
        [id, approver],
      );
      const client = await h.appPool.connect();
      try {
        await client.query('BEGIN');
        await client.query(
          `UPDATE admin_action_approval SET approval_status = 'executed', execution_ref = $2 WHERE id = $1`,
          [id, id],
        );
        await client.query(sql, [id, ...values]);
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
    }

    const coupon = {
      action: 'create_coupon',
      code: 'LIE10',
      kind: 'percent',
      percentBps: 1000,
    };
    const insertCoupon = (bps: number) =>
      attempt(
        'price_tier_change',
        coupon,
        `INSERT INTO coupon (approval_id, code, kind, percent_bps) VALUES ($1, 'LIE10', 'percent', $2)`,
        [bps],
      );
    await expect(insertCoupon(1000)).resolves.toBeUndefined();
    await expect(insertCoupon(9000)).rejects.toThrow('contenu different');

    const tiers = {
      action: 'replace_tiers',
      productId: mug.productId,
      variantId: null,
      channel: 'wholesale',
      currency: 'XAF',
      tiers: [{ minQty: 1, maxQty: null, unitAmountMinor: 500 }],
    };
    const insertTier = (price: number) =>
      attempt(
        'price_tier_change',
        tiers,
        `INSERT INTO price_tier (approval_id, product_id, channel, currency, min_qty, unit_price)
         VALUES ($1, $2, 'wholesale', 'XAF', 1, $3)`,
        [mug.productId, price],
      );
    await expect(insertTier(500)).resolves.toBeUndefined();
    await expect(insertTier(5)).rejects.toThrow('contenu different');

    const country = { code: 'AA', salesStatus: 'blocked', requiredRuleTypes: ['vat'] };
    const insertCountry = (status: string) =>
      attempt(
        'country_suspension',
        country,
        `INSERT INTO trade_country (approval_id, code, sales_status, required_rule_types)
         VALUES ($1, 'AA', $2, '{vat}')`,
        [status],
      );
    await expect(insertCountry('blocked')).resolves.toBeUndefined();
    await expect(insertCountry('open')).rejects.toThrow('contenu different');
  });
});

describe('répartition', () => {
  it('garde le total exact', () => {
    expect(prorate(100, [1, 1, 1])).toEqual([33, 33, 34]);
    expect(prorate(0, [5, 5])).toEqual([0, 0]);
  });
});

// En dernier : remplace le banc partagé par un site sans prestataire de paiement.
describe('sans prestataire de paiement', () => {
  beforeAll(async () => {
    await h.stop();
    h = await startHarness({ paymentProvider: 'none' });
    await seedShop();
  });

  it('refuse la commande sans réserver de stock', async () => {
    const client = await buyer('sans-paiement');
    const quote = await quoteFor(client, 'ZZ');
    const before = await stockOf();
    const refused = await order(client, quote.totalMinor!);
    expect(refused.status).toBe(502);
    expect(await stockOf()).toBe(before);
  });
});
