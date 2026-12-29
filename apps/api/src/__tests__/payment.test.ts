import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, deliverEmails, expireOrders, seedDemoCatalog } from '@fanours/db';
import { providerFor, sandboxProvider, sign, verify } from '../modules/payment/provider.js';
import type { AppConfig } from '../common/config.js';
import { dataOf, staff } from './catalog-support.js';
import {
  type Client,
  PASSWORD,
  registerVerified,
  startHarness,
  WEBHOOK_SECRET,
  type Harness,
} from './support.js';

let h: Harness;
let variantId: string;

interface Status {
  orderStatus: string;
  payable: boolean;
  retryable: boolean;
  refundedMinor: number;
  sandbox: boolean;
  payment: { id: string; status: string; amountMinor: number } | null;
}
interface Invoice {
  id: string;
  number: string;
  type: string;
  totalMinor: number;
  currency: string;
}

async function buyer(name: string): Promise<Client> {
  const client = await registerVerified(h, `${name}@example.test`);
  await client.post('/v1/auth/signin', { email: `${name}@example.test`, password: PASSWORD });
  return client;
}

/** Commande de 24 tasses en attente de paiement. */
async function placeOrder(client: Client, coupon: string | null = null) {
  await client.post('/v1/cart/lines', { variantId, quantity: 24 });
  const quote = dataOf<{ totalMinor: number }>(
    await client.post('/v1/checkout/quote', { country: 'ZZ', couponCode: coupon }),
  );
  const created = await client.post('/v1/orders', {
    idempotencyKey: randomUUID(),
    shippingAddress: {
      recipient: 'Zoë Łódź 王芳',
      line1: '1 rue Fictive',
      city: 'Ville',
      country: 'ZZ',
      phone: '+000 000 000',
    },
    couponCode: coupon,
    acceptTerms: true,
    acknowledgeDeliveryCharges: true,
    expectedTotalMinor: quote.totalMinor,
  });
  expect(created.status).toBe(201);
  return { id: dataOf<{ id: string }>(created).id, total: quote.totalMinor };
}

const status = async (client: Client, id: string) =>
  dataOf<Status>(await client.get(`/v1/orders/${id}/payment`));

const open = async (client: Client, id: string) =>
  dataOf<{ paymentId: string }>(await client.post(`/v1/orders/${id}/payment`, {})).paymentId;

const simulate = (client: Client, paymentId: string, outcome: string) =>
  client.post(`/v1/sandbox/payments/${paymentId}`, { outcome });

const stock = async () =>
  (
    await h.owner.query<{ on_hand: number; reserved: number }>(
      'SELECT on_hand, reserved FROM inventory_item WHERE variant_id = $1',
      [variantId],
    )
  ).rows[0]!;

const reference = async (paymentId: string) =>
  (
    await h.owner.query<{ provider_payment_id: string; currency: string; minor: number }>(
      `SELECT provider_payment_id, currency, minor_units(amount, currency::text)::int AS minor
         FROM payment WHERE id = $1`,
      [paymentId],
    )
  ).rows[0]!;

/** Message du prestataire, envoyé comme le ferait son serveur : ni cookie ni Origin. */
async function webhook(body: unknown, header?: string) {
  const raw = JSON.stringify(body);
  const response = await fetch(`${h.url}/v1/webhooks/payment`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-payment-signature': header ?? sign(WEBHOOK_SECRET, raw, Math.floor(Date.now() / 1000)),
    },
    body: raw,
  });
  return { status: response.status, body: (await response.json()) as { data?: unknown } };
}

const event = async (paymentId: string, type: string, id = `evt_${randomUUID()}`) => {
  const row = await reference(paymentId);
  return {
    id,
    type,
    data: { reference: row.provider_payment_id, amountMinor: row.minor, currency: row.currency },
  };
};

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
  await h.owner.query(
    `INSERT INTO coupon (code, kind, percent_bps, max_redemptions) VALUES ('ESSAI10', 'percent', 1000, 5)`,
  );
});
afterAll(async () => {
  await h.stop();
});

describe('bac à sable', () => {
  const config = (appEnv: AppConfig['appEnv']) =>
    ({ appEnv, paymentProvider: 'sandbox', paymentWebhookSecret: WEBHOOK_SECRET }) as AppConfig;

  it('ne peut pas exister hors local et test', () => {
    for (const env of ['staging', 'production'] as const) {
      expect(providerFor(config(env))).toBeNull();
      expect(() => sandboxProvider(WEBHOOK_SECRET, env)).toThrow();
    }
    expect(providerFor(config('local'))?.isSandbox).toBe(true);
  });

  it('vérifie la signature et sa fraîcheur', () => {
    const body = JSON.stringify({
      id: 'e',
      type: 'payment.succeeded',
      data: { reference: 'r', amountMinor: 1, currency: 'XAF' },
    });
    const header = sign(WEBHOOK_SECRET, body, 1_700_000_000);
    expect(verify(WEBHOOK_SECRET, body, header, 1_700_000_100)).not.toBeNull();
    expect(verify(WEBHOOK_SECRET, body, header, 1_700_000_301)).toBeNull();
    expect(verify('un autre secret', body, header, 1_700_000_000)).toBeNull();
    expect(verify(WEBHOOK_SECRET, `${body} `, header, 1_700_000_000)).toBeNull();
    expect(verify(WEBHOOK_SECRET, body, undefined, 1_700_000_000)).toBeNull();
  });
});

describe('paiement', () => {
  it('rend le même essai à un double clic, et rien au compte d’autrui', async () => {
    const client = await buyer('double');
    const placed = await placeOrder(client);
    const first = await open(client, placed.id);
    expect(await open(client, placed.id)).toBe(first);
    const other = await buyer('autre');
    expect((await other.post(`/v1/orders/${placed.id}/payment`, {})).status).toBe(404);
    expect((await other.get(`/v1/orders/${placed.id}/payment`)).status).toBe(404);
    expect((await simulate(other, first, 'succeed')).status).toBe(404);
    expect(await status(client, placed.id)).toMatchObject({
      orderStatus: 'pending_payment',
      sandbox: true,
      payment: { status: 'pending', amountMinor: placed.total },
    });
  });

  it('ne dit « payé » qu’après un message signé, une seule fois', async () => {
    const client = await buyer('paie');
    const before = await stock();
    const placed = await placeOrder(client);
    const paymentId = await open(client, placed.id);
    const message = await event(paymentId, 'payment.succeeded');

    expect((await webhook(message, 't=1,v1=00')).status).toBe(401);
    const stale = sign(WEBHOOK_SECRET, JSON.stringify(message), 1_700_000_000);
    expect((await webhook(message, stale)).status).toBe(401);
    const forged = { ...message, id: 'evt_faux', data: { ...message.data, amountMinor: 1 } };
    expect((await webhook(forged)).status).toBe(200);
    expect((await status(client, placed.id)).orderStatus).toBe('pending_payment');

    expect(await webhook(message)).toMatchObject({
      status: 200,
      body: { data: { duplicate: false } },
    });
    expect(await webhook(message)).toMatchObject({
      status: 200,
      body: { data: { duplicate: true } },
    });
    // Un second message pour le même paiement ne fait rien de plus.
    await webhook({ ...message, id: 'evt_encore' });

    expect(await status(client, placed.id)).toMatchObject({
      orderStatus: 'paid',
      payable: false,
      payment: { status: 'succeeded' },
    });
    expect(await stock()).toEqual({
      on_hand: before.on_hand - 24,
      reserved: before.reserved,
    });
    const steps = await h.owner.query<{ to_status: string }>(
      'SELECT to_status FROM order_status_event WHERE order_id = $1 ORDER BY occurred_at, to_status DESC',
      [placed.id],
    );
    expect(steps.rows.map((row) => row.to_status)).toEqual(
      expect.arrayContaining(['pending_payment', 'payment_processing', 'paid']),
    );
    const receipts = dataOf<{ invoices: Invoice[] }>(
      await client.get(`/v1/invoices?order=${placed.id}`),
    ).invoices;
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({ type: 'receipt', totalMinor: placed.total });
    expect((await client.post(`/v1/orders/${placed.id}/payment`, {})).status).toBe(409);
  });

  it('ne laisse pas l’expiration annuler un paiement en cours', async () => {
    const client = await buyer('encours');
    const placed = await placeOrder(client);
    const paymentId = await open(client, placed.id);
    await simulate(client, paymentId, 'processing');
    await expireOrders(createDb(h.appPool), 'test', -1);
    expect((await status(client, placed.id)).orderStatus).toBe('payment_processing');
    await simulate(client, paymentId, 'succeed');
    expect((await status(client, placed.id)).orderStatus).toBe('paid');
  });

  it('rend stock et coupon après un refus, et les reprend à la relance', async () => {
    const client = await buyer('refus');
    const used = async () =>
      (
        await h.owner.query<{ redeemed_count: number }>(
          `SELECT redeemed_count FROM coupon WHERE code = 'ESSAI10'`,
        )
      ).rows[0]!.redeemed_count;
    const before = await stock();
    const coupons = await used();
    const placed = await placeOrder(client, 'ESSAI10');
    await simulate(client, await open(client, placed.id), 'fail');
    expect(await status(client, placed.id)).toMatchObject({
      orderStatus: 'payment_failed',
      retryable: true,
    });
    expect((await stock()).reserved).toBe(before.reserved);
    expect(await used()).toBe(coupons);

    const retried = await client.post(`/v1/orders/${placed.id}/retry`, {});
    expect(retried.status).toBe(200);
    expect(dataOf<Status>(retried)).toMatchObject({
      orderStatus: 'pending_payment',
      payable: true,
    });
    expect((await stock()).reserved).toBe(before.reserved + 24);
    expect(await used()).toBe(coupons + 1);

    const second = await open(client, placed.id);
    await simulate(client, second, 'succeed');
    expect((await status(client, placed.id)).orderStatus).toBe('paid');
  });

  it('n’ouvre ni ne relance un paiement vers un pays suspendu', async () => {
    const client = await buyer('suspendu');
    const pending = await placeOrder(client);
    const failed = await placeOrder(client);
    await simulate(client, await open(client, failed.id), 'fail');
    const sell = async (salesStatus: string) => {
      await h.owner.query('ALTER TABLE trade_country DISABLE TRIGGER USER');
      await h.owner.query(`UPDATE trade_country SET sales_status = $1 WHERE code = 'ZZ'`, [
        salesStatus,
      ]);
      await h.owner.query('ALTER TABLE trade_country ENABLE TRIGGER USER');
    };
    await sell('blocked');
    for (const path of [`${pending.id}/payment`, `${failed.id}/retry`]) {
      const reply = await client.post(`/v1/orders/${path}`, {});
      expect(reply.status).toBe(409);
      expect(reply.body.error.code).toBe('order_unavailable');
    }
    await sell('open');
    expect((await client.post(`/v1/orders/${pending.id}/payment`, {})).status).toBe(201);
  });

  it('refuse clairement la relance quand le code promo a servi ailleurs', async () => {
    const client = await buyer('reutilise');
    const first = await placeOrder(client, 'ESSAI10');
    await simulate(client, await open(client, first.id), 'fail');
    await placeOrder(client, 'ESSAI10');
    const retried = await client.post(`/v1/orders/${first.id}/retry`, {});
    expect(retried.status).toBe(409);
    expect(retried.body.error.code).toBe('coupon_used');
  });

  it('inscrit un paiement tardif ou en double pour la finance, avec une alerte', async () => {
    const client = await buyer('finance');
    const anomalies = async () =>
      (
        await h.owner.query<{ result: string }>(
          `SELECT payload->>'result' AS result FROM outbox_event
            WHERE event_type = 'payment.anomaly' AND payload->>'orderId' = $1 ORDER BY 1`,
          [placed.id],
        )
      ).rows.map((row) => row.result);
    const placed = await placeOrder(client);
    const first = await open(client, placed.id);
    await simulate(client, first, 'fail');
    await client.post(`/v1/orders/${placed.id}/cancel`, {});
    await webhook(await event(first, 'payment.succeeded'));
    expect(await anomalies()).toEqual(['late_payment']);

    const other = await placeOrder(client);
    const lost = await open(client, other.id);
    await simulate(client, lost, 'fail');
    await client.post(`/v1/orders/${other.id}/retry`, {});
    await simulate(client, await open(client, other.id), 'succeed');
    placed.id = other.id;
    await webhook(await event(lost, 'payment.succeeded'));
    expect(await anomalies()).toEqual(['duplicate_payment']);
    expect(h.logs.join()).toMatch(/"level":"error"[^\n]*payment\.anomaly/);
  });

  it('détecte un manque de stock sur la quantité, pas seulement sur la variante', async () => {
    const client = await buyer('manque');
    const placed = await placeOrder(client);
    const paymentId = await open(client, placed.id);
    // Aucune route n'ampute une réservation : la base est modifiée directement.
    await h.owner.query(
      `UPDATE stock_reservation SET qty = 1 WHERE state = 'held'
          AND cart_id = (SELECT (snapshot->>'cartId')::uuid FROM orders WHERE id = $1)`,
      [placed.id],
    );
    await webhook(await event(paymentId, 'payment.succeeded', 'evt_manque'));
    const found = await h.owner.query<{ processing_result: string }>(
      `SELECT processing_result FROM payment_event WHERE provider_event_id = 'evt_manque'`,
    );
    expect(found.rows[0]!.processing_result).toBe('stock_shortfall');
  });
});

describe('paiement confirmé après un refus ou une expiration', () => {
  const retry = (client: Client, id: string) => client.post(`/v1/orders/${id}/retry`, {});
  const payments = async (orderId: string) =>
    (
      await h.owner.query<{ status: string }>(
        'SELECT status FROM payment WHERE order_id = $1 ORDER BY created_at',
        [orderId],
      )
    ).rows.map((row) => row.status);
  const resultOf = async (eventId: string) =>
    (
      await h.owner.query<{ processing_result: string }>(
        'SELECT processing_result FROM payment_event WHERE provider_event_id = $1',
        [eventId],
      )
    ).rows[0]!.processing_result;
  const failedOrder = async (name: string) => {
    const client = await buyer(name);
    const placed = await placeOrder(client);
    const first = await open(client, placed.id);
    await simulate(client, first, 'fail');
    return { client, placed, first };
  };

  it('règle une commande expirée tant que le stock le permet', async () => {
    const client = await buyer('tard');
    const before = await stock();
    const placed = await placeOrder(client, 'ESSAI10');
    const paymentId = await open(client, placed.id);
    await expireOrders(createDb(h.appPool), 'test', -1);
    await webhook(await event(paymentId, 'payment.succeeded', 'evt_tard'));
    expect(await resultOf('evt_tard')).toBe('applied');
    expect((await status(client, placed.id)).orderStatus).toBe('paid');
    // L’expiration forcée libère aussi les autres commandes : seul le stock physique compte.
    expect((await stock()).on_hand).toBe(before.on_hand - 24);
    expect((await retry(client, placed.id)).body.error.code).toBe('payment_received');
  });

  it('bloque tout nouveau paiement quand la commande ne peut plus être servie', async () => {
    const { client, placed, first } = await failedOrder('rupture');
    const before = await stock();
    const shelve = (quantity: string) =>
      h.owner.query(`UPDATE inventory_item SET safety_stock = ${quantity} WHERE variant_id = $1`, [
        variantId,
      ]);
    await shelve('on_hand - reserved');
    await webhook(await event(first, 'payment.succeeded', 'evt_rupture'));
    await shelve('0');
    expect(await resultOf('evt_rupture')).toBe('late_payment');
    expect(await stock()).toEqual(before);
    expect(await status(client, placed.id)).toMatchObject({
      orderStatus: 'payment_failed',
      payable: false,
      retryable: false,
    });
    for (const route of ['retry', 'payment']) {
      const reply = await client.post(`/v1/orders/${placed.id}/${route}`, {});
      expect(reply.status).toBe(409);
      expect(reply.body.error.code).toBe('payment_received');
    }
    expect(await payments(placed.id)).toEqual(['succeeded']);
  });

  it('règle la commande relancée et ferme l’essai devenu inutile', async () => {
    const { client, placed, first } = await failedOrder('relance');
    await retry(client, placed.id);
    const second = await open(client, placed.id);
    const replay = await event(second, 'payment.succeeded', 'evt_second');
    await webhook(await event(first, 'payment.succeeded'));
    expect((await status(client, placed.id)).orderStatus).toBe('paid');
    expect(await payments(placed.id)).toEqual(['succeeded', 'expired']);
    expect((await simulate(client, second, 'succeed')).status).toBe(409);
    // Le prestataire a tout de même encaissé le second essai : la finance rembourse.
    await webhook(replay);
    expect(await resultOf('evt_second')).toBe('duplicate_payment');
  });

  it('n’encaisse qu’une fois quand la relance et la confirmation se croisent', async () => {
    for (const name of ['course1', 'course2', 'course3']) {
      const { client, placed, first } = await failedOrder(name);
      const late = await event(first, 'payment.succeeded');
      const [confirmed] = await Promise.all([webhook(late), retry(client, placed.id)]);
      expect(confirmed.status).toBe(200);
      expect((await status(client, placed.id)).orderStatus).toBe('paid');
      expect((await client.post(`/v1/orders/${placed.id}/payment`, {})).status).toBe(409);
      expect(await payments(placed.id)).toEqual(['succeeded']);
    }
  });
});

describe('remboursement', () => {
  it('exige finance, second facteur et deux personnes, sans jamais rembourser deux fois', async () => {
    const client = await buyer('rembourse');
    const placed = await placeOrder(client);
    await simulate(client, await open(client, placed.id), 'succeed');
    const asked = { amountMinor: placed.total, reason: 'Essai' };
    expect((await client.post(`/v1/admin/orders/${placed.id}/refunds`, asked)).status).toBe(403);
    const support = await staff(h, 'support@example.test', 'support_agent');
    expect((await support.post(`/v1/admin/orders/${placed.id}/refunds`, asked)).status).toBe(403);

    const first = await staff(h, 'finance1@example.test', 'finance_manager');
    const second = await staff(h, 'finance2@example.test', 'finance_manager');
    const half = Math.floor(placed.total / 2);
    const request = async (amountMinor: number) =>
      first.post(`/v1/admin/orders/${placed.id}/refunds`, { amountMinor, reason: 'Essai' });
    expect((await request(placed.total + 1)).status).toBe(409);
    const approval = dataOf<{ id: string }>(await request(half)).id;
    expect((await request(half)).status).toBe(409);

    const approve = `/v1/admin/refunds/approvals/${approval}/approve`;
    const execute = `/v1/admin/refunds/approvals/${approval}/execute`;
    expect((await first.post(approve, {})).status).toBe(403);
    expect((await first.post(execute, {})).status).toBe(409);
    expect((await second.post(approve, {})).status).toBe(200);
    expect((await first.post(execute, {})).status).toBe(200);
    expect((await first.post(execute, {})).status).toBe(409);
    expect(await status(client, placed.id)).toMatchObject({
      orderStatus: 'partially_refunded',
      refundedMinor: half,
      payment: { status: 'partially_refunded' },
    });

    // Le reste, puis plus rien.
    const rest = dataOf<{ id: string }>(await request(placed.total - half)).id;
    await second.post(`/v1/admin/refunds/approvals/${rest}/approve`, {});
    await first.post(`/v1/admin/refunds/approvals/${rest}/execute`, {});
    expect(await status(client, placed.id)).toMatchObject({
      orderStatus: 'refunded',
      refundedMinor: placed.total,
    });
    expect((await request(1)).status).toBe(409);
    const notes = dataOf<{ invoices: Invoice[] }>(
      await client.get(`/v1/invoices?order=${placed.id}`),
    ).invoices.filter((invoice) => invoice.type === 'credit_note');
    expect(notes.map((note) => note.totalMinor).sort()).toEqual([half, placed.total - half].sort());
  });

  const refundAll = async (orderId: string, name: string, extra: object, amountMinor: number) => {
    const first = await staff(h, `${name}-1@example.test`, 'finance_manager');
    const second = await staff(h, `${name}-2@example.test`, 'finance_manager');
    const asked = { amountMinor, reason: 'Essai', ...extra };
    const approval = dataOf<{ id: string }>(
      await first.post(`/v1/admin/orders/${orderId}/refunds`, asked),
    ).id;
    await second.post(`/v1/admin/refunds/approvals/${approval}/approve`, {});
    const done = await first.post(`/v1/admin/refunds/approvals/${approval}/execute`, {});
    expect(done.status).toBe(200);
    return first;
  };
  const rowsOf = async (orderId: string) =>
    (
      await h.owner.query<{ id: string; status: string }>(
        'SELECT id, status FROM payment WHERE order_id = $1 ORDER BY paid_at, created_at',
        [orderId],
      )
    ).rows;
  const statuses = async (orderId: string) =>
    (
      await h.owner.query<{ to_status: string }>(
        'SELECT to_status FROM order_status_event WHERE order_id = $1 ORDER BY occurred_at',
        [orderId],
      )
    ).rows.map((row) => row.to_status);

  it('rembourse un paiement en double sans toucher à la commande', async () => {
    const client = await buyer('encaisse2');
    const placed = await placeOrder(client);
    const first = await open(client, placed.id);
    await simulate(client, first, 'fail');
    await client.post(`/v1/orders/${placed.id}/retry`, {});
    const second = await open(client, placed.id);
    await webhook(await event(first, 'payment.succeeded'));
    await webhook(await event(second, 'payment.succeeded'));
    const [settling, duplicate] = await rowsOf(placed.id);
    expect(settling!.id).toBe(first);

    const finance = await staff(h, 'double-0@example.test', 'finance_manager');
    const blind = await finance.post(`/v1/admin/orders/${placed.id}/refunds`, {
      amountMinor: placed.total,
      reason: 'Essai',
    });
    expect(blind.status).toBe(400);
    const seen = dataOf<{ payments: { id: string }[] }>(
      await finance.get(`/v1/admin/orders/${placed.id}`),
    ).payments.map((payment) => payment.id);
    expect(seen).toEqual([first, second]);

    await refundAll(placed.id, 'double', { paymentId: duplicate!.id }, placed.total);
    expect(await status(client, placed.id)).toMatchObject({
      orderStatus: 'paid',
      refundedMinor: 0,
    });
    expect(await statuses(placed.id)).not.toContain('refund_pending');
    expect((await rowsOf(placed.id)).map((row) => row.status)).toEqual(['succeeded', 'refunded']);
  });

  it('rembourse un paiement tardif et laisse la commande annulée', async () => {
    const client = await buyer('annulee');
    const placed = await placeOrder(client);
    const paymentId = await open(client, placed.id);
    await client.post(`/v1/orders/${placed.id}/cancel`, {});
    await webhook(await event(paymentId, 'payment.succeeded'));

    await refundAll(placed.id, 'annulee', {}, placed.total);
    expect(await status(client, placed.id)).toMatchObject({
      orderStatus: 'cancelled',
      refundedMinor: 0,
      payment: { status: 'refunded' },
    });
    expect(await statuses(placed.id)).not.toContain('refund_pending');
  });

  it('refuse en base un remboursement sans approbation', async () => {
    const paid = await h.owner.query<{ id: string; currency: string }>(
      `SELECT id, currency FROM payment WHERE status = 'succeeded' LIMIT 1`,
    );
    const { rows } = await h.owner.query<{ id: string }>('SELECT id FROM "user" LIMIT 2');
    await expect(
      h.appPool.query(
        `INSERT INTO refund (payment_id, amount, currency, reason, requested_by, approved_by, idempotency_key)
         VALUES ($1, 1, $2, 'x', $3, $4, 'sans')`,
        [paid.rows[0]!.id, paid.rows[0]!.currency, rows[0]!.id, rows[1]!.id],
      ),
    ).rejects.toThrow(/approbation/);
    await expect(h.appPool.query('UPDATE payment SET amount = 1')).rejects.toThrow(/permission/);
    await expect(h.appPool.query('UPDATE invoice SET total = 0')).rejects.toThrow(/permission/);
  });
});

describe('documents', () => {
  it('rend un PDF au seul propriétaire, par un lien signé et court', async () => {
    const client = await buyer('pdf');
    const placed = await placeOrder(client);
    await simulate(client, await open(client, placed.id), 'succeed');
    const [receipt] = dataOf<{ invoices: Invoice[] }>(
      await client.get(`/v1/invoices?order=${placed.id}`),
    ).invoices;
    const other = await buyer('curieux');
    expect((await other.post(`/v1/invoices/${receipt!.id}/link`, {})).status).toBe(404);
    const { url } = dataOf<{ url: string }>(
      await client.post(`/v1/invoices/${receipt!.id}/link`, {}),
    );
    const pdf = await fetch(`${h.url}${url}`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get('content-type')).toBe('application/pdf');
    const content = Buffer.from(await pdf.arrayBuffer());
    expect(content.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await fetch(`${h.url}${url}`)).status).toBe(200);
    expect((await fetch(`${h.url}${url.replace(/signature=./, 'signature=z')}`)).status).toBe(404);
    expect((await fetch(`${h.url}${url.replace(/expires=\d+/, 'expires=1')}`)).status).toBe(404);
    expect((await fetch(`${h.url}/v1/documents/${receipt!.id}`)).status).toBe(400);
  });
});

describe('devises sans décimale', () => {
  it('encaisse le montant entier exact en XAF', async () => {
    const found = await h.owner.query<{ minor: number; text: string }>(
      `SELECT minor_units(1500.0000, 'XAF')::int AS minor, 'XAF' AS text`,
    );
    expect(found.rows[0]!.minor).toBe(1500);
  });
});

describe('notifications et e-mails', () => {
  it('prévient une fois, puis met à l’écart ce qui ne part pas', async () => {
    const client = await buyer('avis');
    const placed = await placeOrder(client);
    await simulate(client, await open(client, placed.id), 'succeed');
    const inbox = dataOf<{ unread: number; notifications: { id: string; type: string }[] }>(
      await client.get('/v1/notifications'),
    );
    expect(inbox.unread).toBe(3);
    expect(inbox.notifications.map((entry) => entry.type).sort()).toEqual([
      'invoice_available',
      'order_created',
      'payment_succeeded',
    ]);
    const id = inbox.notifications[0]!.id;
    const other = await buyer('voisin');
    expect((await other.post(`/v1/notifications/${id}/read`, {})).status).toBe(404);
    expect((await client.post(`/v1/notifications/${id}/read`, {})).status).toBe(200);
    expect(dataOf<{ unread: number }>(await client.get('/v1/notifications')).unread).toBe(2);
    const locked = await client.call('PUT', '/v1/notification-preferences', {
      type: 'payment_succeeded',
      channel: 'email',
      enabled: false,
    });
    expect(locked.status).toBe(400);

    const db = createDb(h.appPool);
    const down = () => Promise.reject(new Error('panne'));
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await h.owner.query('UPDATE email_delivery SET next_attempt_at = now()');
      await deliverEmails(db, down, 100);
    }
    const dead = await h.owner.query<{ id: string }>(
      `SELECT id FROM email_delivery WHERE status = 'dead' AND to_email = 'avis@example.test'
         AND template_key = 'payment_succeeded'`,
    );
    expect(dead.rows).toHaveLength(1);
    const staffer = await staff(h, 'commandes@example.test', 'order_manager');
    expect((await client.post(`/v1/admin/emails/${dead.rows[0]!.id}/retry`, {})).status).toBe(403);
    expect((await staffer.post(`/v1/admin/emails/${dead.rows[0]!.id}/retry`, {})).status).toBe(200);
    const sent: string[] = [];
    await deliverEmails(db, (job) => Promise.resolve(void sent.push(job.toEmail)), 100);
    expect(sent).toContain('avis@example.test');
  });
});
