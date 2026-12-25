import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, expireOrders, seedDemoCatalog } from '@fanours/db';
import { dataOf, staff } from './catalog-support.js';
import { PASSWORD, registerVerified, startHarness, type Client, type Harness } from './support.js';

let h: Harness;
let variantId: string;

async function buyer(name: string): Promise<Client> {
  const client = await registerVerified(h, `${name}@example.test`);
  await client.post('/v1/auth/signin', { email: `${name}@example.test`, password: PASSWORD });
  return client;
}

async function order(client: Client, quantity = 24) {
  await client.post('/v1/cart/lines', { variantId, quantity });
  const quote = dataOf<{ totalMinor: number }>(
    await client.post('/v1/checkout/quote', { country: 'ZZ' }),
  );
  const reply = await client.post('/v1/orders', {
    idempotencyKey: randomUUID(),
    shippingAddress: {
      recipient: 'Cliente d’essai',
      line1: '1 rue Fictive',
      city: 'Ville',
      country: 'ZZ',
      phone: '+000 000 000',
    },
    acceptTerms: true,
    acknowledgeDeliveryCharges: true,
    expectedTotalMinor: quote.totalMinor,
  });
  return { reply, id: reply.status === 201 ? dataOf<{ id: string }>(reply).id : '' };
}

const reserved = async () =>
  (
    await h.owner.query<{ n: number }>(
      'SELECT coalesce(sum(reserved), 0)::int AS n FROM inventory_item WHERE variant_id = $1',
      [variantId],
    )
  ).rows[0]!.n;

const expire = () => expireOrders(createDb(h.appPool), 'test', -1);

beforeAll(async () => {
  h = await startHarness();
  const { rows } = await h.owner.query<{ name: string }>('SELECT current_database() AS name');
  await h.owner.query(`ALTER DATABASE "${rows[0]!.name}" SET fanours.local_database = 'on'`);
  const url = h.owner.options.connectionString!;
  await seedDemoCatalog(url, { APP_ENV: 'local', DATABASE_URL: url, DATABASE_MIGRATION_URL: url });
  variantId = (
    await h.owner.query<{ id: string }>(
      `SELECT id FROM product_variant WHERE sku = 'DEMO-TASSE-STD'`,
    )
  ).rows[0]!.id;
  await h.owner.query('UPDATE inventory_item SET on_hand = 100000 WHERE variant_id = $1', [
    variantId,
  ]);
});
afterAll(async () => {
  await h.stop();
});

describe('accaparement du stock', () => {
  it('plafonne les unités retenues par un compte', async () => {
    const client = await buyer('gros');
    const before = await reserved();
    const { reply } = await order(client, 12_000);
    expect(reply.status).toBe(409);
    expect(reply.body.error.code).toBe('order_limit');
    expect(await reserved()).toBe(before);
  });

  it('impose un délai après une commande expirée', async () => {
    const client = await buyer('expire');
    expect((await order(client)).reply.status).toBe(201);
    await expire();
    const again = await order(client);
    expect(again.reply.status).toBe(429);
    expect(again.reply.body.error.code).toBe('order_paused');
    expect(Number(again.reply.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('laisse le client annuler une commande impayée, et rend le stock', async () => {
    const client = await buyer('annule');
    const before = await reserved();
    const placed = await order(client);
    const other = await buyer('tiers');
    expect((await other.post(`/v1/orders/${placed.id}/cancel`, {})).status).toBe(404);
    expect((await client.post(`/v1/orders/${placed.id}/cancel`, {})).status).toBe(200);
    expect(await reserved()).toBe(before);
    expect((await client.post(`/v1/orders/${placed.id}/cancel`, {})).status).toBe(409);
  });

  it('refuse d’annuler une commande payée', async () => {
    const client = await buyer('payee');
    const placed = await order(client);
    const { paymentId } = dataOf<{ paymentId: string }>(
      await client.post(`/v1/orders/${placed.id}/payment`, {}),
    );
    await client.post(`/v1/sandbox/payments/${paymentId}`, { outcome: 'succeed' });
    expect((await client.post(`/v1/orders/${placed.id}/cancel`, {})).status).toBe(409);
  });

  it('laisse le support annuler, pas le marketing', async () => {
    const client = await buyer('aide');
    const placed = await order(client);
    const marketing = await staff(h, 'vitrine@example.test', 'marketing_manager');
    expect((await marketing.post(`/v1/admin/orders/${placed.id}/cancel`, {})).status).toBe(403);
    const support = await staff(h, 'aide-support@example.test', 'support_agent');
    expect((await support.post(`/v1/admin/orders/${placed.id}/cancel`, {})).status).toBe(200);
  });

  it('bloque après cinq commandes abandonnées dans la journée', async () => {
    const client = await buyer('boucle');
    for (let turn = 0; turn < 5; turn += 1) {
      const placed = await order(client);
      expect(placed.reply.status).toBe(201);
      await client.post(`/v1/orders/${placed.id}/cancel`, {});
    }
    expect((await order(client)).reply.body.error.code).toBe('order_paused');
  });

  it('compte chaque refus de paiement et plafonne les relances', async () => {
    const client = await buyer('refuse');
    const before = await reserved();
    const placed = await order(client);
    const decline = async () => {
      const { paymentId } = dataOf<{ paymentId: string }>(
        await client.post(`/v1/orders/${placed.id}/payment`, {}),
      );
      await client.post(`/v1/sandbox/payments/${paymentId}`, { outcome: 'fail' });
    };
    await decline();
    for (let turn = 1; turn < 5; turn += 1) {
      expect((await client.post(`/v1/orders/${placed.id}/retry`, {})).status).toBe(200);
      await decline();
    }
    const retried = await client.post(`/v1/orders/${placed.id}/retry`, {});
    expect(retried.body.error.code).toBe('order_paused');
    expect((await order(client)).reply.body.error.code).toBe('order_paused');
    expect(await reserved()).toBe(before);
  });

  it('dit pourquoi une quatrième commande en attente est refusée', async () => {
    const client = await buyer('quatre');
    for (let turn = 0; turn < 3; turn += 1) expect((await order(client)).reply.status).toBe(201);
    const { reply } = await order(client);
    expect(reply.status).toBe(409);
    expect(reply.body.error.code).toBe('pending_limit');
  });
});
