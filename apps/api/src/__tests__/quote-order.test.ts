import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dataOf } from './catalog-support.js';
import { offer, quoteWorld, requested, sendOffer } from './quote-support.js';
import { startHarness, type Client, type Harness } from './support.js';

let h: Harness;
let world: Awaited<ReturnType<typeof quoteWorld>>;

const accept = (client: Client, id: string, extra: Record<string, unknown> = {}) =>
  client.post(`/v1/quote-requests/${id}/accept`, {
    revisionNo: 1,
    acceptTerms: true,
    acknowledgeDeliveryCharges: true,
    ...extra,
  });

async function offered(name: string, extra: Record<string, unknown> = {}) {
  const made = await requested(h, name, world.variantId);
  await sendOffer(world.author, world.sender, made.id, offer(world.variantId, extra));
  return made;
}

const orderCount = async () =>
  Number((await h.owner.query<{ n: string }>('SELECT count(*) AS n FROM orders')).rows[0]!.n);

beforeAll(async () => {
  h = await startHarness();
  world = await quoteWorld(h);
});
afterAll(async () => {
  await h.stop();
});

describe('devis accepté', () => {
  it('devient une seule commande, aux montants figés de l’offre', async () => {
    const { client, id, number } = await offered('accord');
    // Le catalogue change après l'offre : la commande ne le relit pas.
    await h.owner.query(`ALTER TABLE price_tier DISABLE TRIGGER USER;
      UPDATE price_tier SET unit_price = unit_price * 3;
      ALTER TABLE price_tier ENABLE TRIGGER USER`);

    const [first, second] = await Promise.all([accept(client, id), accept(client, id)]);
    expect([first.status, second.status]).toEqual([201, 201]);
    const order = dataOf<{ id: string }>(first);
    expect(dataOf<{ id: string }>(second).id).toBe(order.id);
    expect(dataOf<{ id: string }>(await accept(client, id)).id).toBe(order.id);
    expect(await orderCount()).toBe(1);

    expect(dataOf(await client.get(`/v1/orders/${order.id}`))).toMatchObject({
      status: 'pending_payment',
      incoterm: 'DAP',
      subtotalMinor: 9600,
      shippingMinor: 5000,
      totalMinor: 14_600,
      lines: [{ quantity: 48, unitAmountMinor: 200 }],
    });
    const kept = await h.owner.query<{ terms: string; quote: string; held: string }>(
      `SELECT payment_terms AS terms, snapshot->'quote'->>'number' AS quote,
         (SELECT sum(qty) FROM stock_reservation WHERE state = 'held') AS held
       FROM orders WHERE id = $1`,
      [order.id],
    );
    expect(kept.rows[0]).toEqual({ terms: 'Paiement à la commande', quote: number, held: '48' });
    expect(dataOf(await client.get(`/v1/quote-requests/${id}`))).toMatchObject({
      status: 'converted',
      orderId: order.id,
    });
    // Pays sans règle confirmée : le devis accepté reste payable.
    expect((await client.post(`/v1/orders/${order.id}/payment`, {})).status).toBe(201);
  });

  it('refuse l’offre remplacée, périmée, non acquittée ou d’un autre', async () => {
    const { client, id } = await offered('refus');
    const other = await requested(h, 'intrus', world.variantId);
    expect((await accept(other.client, id)).status).toBe(404);
    expect((await accept(client, id, { acknowledgeDeliveryCharges: false })).status).toBe(400);
    expect((await accept(client, id, { acceptTerms: false })).status).toBe(400);

    await sendOffer(world.author, world.sender, id, offer(world.variantId));
    expect((await accept(client, id)).status).toBe(409);

    await h.owner.query(
      `ALTER TABLE quote_revision DISABLE TRIGGER USER;
       UPDATE quote_revision SET created_at = now() - interval '2 days',
         valid_until = now() - interval '1 day' WHERE quote_id = '${id}';
       ALTER TABLE quote_revision ENABLE TRIGGER USER`,
    );
    expect((await accept(client, id, { revisionNo: 2 })).status).toBe(409);
    expect(await orderCount()).toBe(1);
  });

  it('dispense des plafonds de montant, pas de la pause après des échecs', async () => {
    const { client, id } = await offered('echecs', {
      lines: [{ variantId: world.variantId, quantity: 48, unitAmountMinor: 100_000_000 }],
    });
    const order = dataOf<{ id: string }>(await accept(client, id));
    expect(order.id).toBeDefined();
    const again = await requested(h, 'echecs-bis', world.variantId);
    await h.owner.query(
      'UPDATE quote_request SET user_id = (SELECT user_id FROM orders WHERE id = $1) WHERE id = $2',
      [order.id, again.id],
    );
    await sendOffer(world.author, world.sender, again.id, offer(world.variantId));
    await h.owner.query(
      `INSERT INTO order_status_event (order_id, from_status, to_status, actor_type, correlation_id)
       SELECT $1, 'pending_payment', 'payment_failed', 'system', 'test' FROM generate_series(1, 5)`,
      [order.id],
    );
    const refused = await accept(client, again.id);
    expect(refused.body.error.code).toBe('order_paused');
  });

  it('refuse une ligne offerte à zéro', async () => {
    const { id } = await requested(h, 'gratuit', world.variantId);
    const draft = await world.author.post(
      `/v1/admin/quote-requests/${id}/revisions`,
      offer(world.variantId, {
        lines: [{ variantId: world.variantId, quantity: 48, unitAmountMinor: 0 }],
      }),
    );
    expect(draft.status).toBe(400);
  });

  it('n’accepte pas pour une entreprise suspendue', async () => {
    const { client, id } = await offered('suspendue');
    await h.owner.query(
      `INSERT INTO business_account
         (user_id, legal_name, country, address, phone, contact_role, status)
       SELECT user_id, 'Société', 'FR', '1 rue', '+000 000 000', 'Gérant', 'suspended'
       FROM quote_request WHERE id = $1`,
      [id],
    );
    expect((await accept(client, id)).status).toBe(409);
  });
});
