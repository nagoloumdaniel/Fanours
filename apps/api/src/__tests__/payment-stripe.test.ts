// Parcours Stripe contre un faux serveur : rien n'est vérifié contre Stripe réel.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { reconcileDay, createDb, seedDemoCatalog } from '@fanours/db';
import { stripeFromEnv } from '@fanours/payment';
import { providerFor, stripeProvider } from '../modules/payment/provider.js';
import { sign } from '../modules/payment/provider.js';
import type { AppConfig } from '../common/config.js';
import { dataOf, staff } from './catalog-support.js';
import { startFakeStripe, STRIPE_SECRET, stripeSignature } from './stripe-fake.js';
import {
  type Client,
  ORIGIN,
  PASSWORD,
  registerVerified,
  startHarness,
  type Harness,
} from './support.js';

let h: Harness;
let fake: Awaited<ReturnType<typeof startFakeStripe>>;
let variantId: string;

interface Status {
  orderStatus: string;
  payable: boolean;
  refundedMinor: number;
  sandbox: boolean;
  testMode: boolean;
  payment: { id: string; status: string; amountMinor: number } | null;
}
interface Started {
  paymentId: string;
  path: string;
  url?: string;
  sandbox: boolean;
}

async function buyer(name: string): Promise<Client> {
  const client = await registerVerified(h, `${name}@example.test`);
  await client.post('/v1/auth/signin', { email: `${name}@example.test`, password: PASSWORD });
  return client;
}

/** Commande de 24 tasses en attente de paiement. */
async function placeOrder(client: Client) {
  await client.post('/v1/cart/lines', { variantId, quantity: 24 });
  const quote = dataOf<{ totalMinor: number }>(
    await client.post('/v1/checkout/quote', { country: 'ZZ', couponCode: null }),
  );
  const created = await client.post('/v1/orders', {
    idempotencyKey: randomUUID(),
    shippingAddress: {
      recipient: 'Essai',
      line1: '1 rue Fictive',
      city: 'Ville',
      country: 'ZZ',
      phone: '+000 000 000',
    },
    couponCode: null,
    acceptTerms: true,
    acknowledgeDeliveryCharges: true,
    expectedTotalMinor: quote.totalMinor,
  });
  expect(created.status).toBe(201);
  return { id: dataOf<{ id: string }>(created).id, total: quote.totalMinor };
}

const pay = (client: Client, orderId: string, locale?: string) =>
  client.post(`/v1/orders/${orderId}/payment`, locale ? { locale } : {});

const status = async (client: Client, id: string) =>
  dataOf<Status>(await client.get(`/v1/orders/${id}/payment`));

/** Commande ouverte chez le faux Stripe. */
async function opened(name: string) {
  const client = await buyer(name);
  const placed = await placeOrder(client);
  const started = dataOf<Started>(await pay(client, placed.id));
  const session = fake.sessions.at(-1)!;
  return { client, placed, started, session };
}

/** Comme le serveur de Stripe : ni cookie ni Origin. */
async function deliver(event: unknown, header?: string, name = 'stripe-signature') {
  const raw = JSON.stringify(event);
  const response = await fetch(`${h.url}/v1/webhooks/payment`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', [name]: header ?? stripeSignature(raw) },
    body: raw,
  });
  return { status: response.status, body: (await response.json()) as { data?: unknown } };
}

const reserved = async () =>
  (
    await h.owner.query<{ reserved: number }>(
      'SELECT reserved FROM inventory_item WHERE variant_id = $1',
      [variantId],
    )
  ).rows[0]!.reserved;

beforeAll(async () => {
  fake = await startFakeStripe();
  h = await startHarness({
    paymentProvider: 'stripe',
    paymentApiKey: 'sk_test_cle_de_test',
    paymentWebhookSecret: STRIPE_SECRET,
    stripeApiUrl: fake.url,
  });
  const { rows } = await h.owner.query<{ name: string }>('SELECT current_database() AS name');
  await h.owner.query(`ALTER DATABASE "${rows[0]!.name}" SET fanours.local_database = 'on'`);
  const url = h.owner.options.connectionString!;
  await seedDemoCatalog(url, { APP_ENV: 'local', DATABASE_URL: url, DATABASE_MIGRATION_URL: url });
  variantId = (
    await h.owner.query<{ id: string }>(
      `SELECT id FROM product_variant WHERE sku = 'DEMO-TASSE-STD'`,
    )
  ).rows[0]!.id;
});
afterAll(async () => {
  await h.stop();
  await fake.stop();
});

describe('configuration', () => {
  const config = (overrides: Partial<AppConfig>) =>
    ({
      appEnv: 'test',
      appBaseUrl: ORIGIN,
      paymentProvider: 'stripe',
      paymentApiKey: 'sk_test_x',
      paymentWebhookSecret: STRIPE_SECRET,
      ...overrides,
    }) as AppConfig;

  it('n’existe qu’avec une clé et un secret Stripe', () => {
    expect(providerFor(config({}))).toMatchObject({
      name: 'stripe',
      isSandbox: false,
      isTest: true,
    });
    expect(providerFor(config({ paymentApiKey: 'x' }))).toBeNull();
    expect(providerFor(config({ paymentWebhookSecret: 'w'.repeat(16) }))).toBeNull();
    expect(() => providerFor(config({ paymentApiKey: 'sk_live_x' }))).toThrow(/interdite/);
  });

  it('refuse une devise que Stripe n’accepte pas, sans appel ni conversion', async () => {
    const before = fake.state.calls;
    const stripe = stripeFromEnv({
      appEnv: 'test',
      provider: 'stripe',
      apiKey: 'sk_test_x',
      webhookSecret: STRIPE_SECRET,
      baseUrl: fake.url,
    })!;
    await expect(
      stripeProvider(stripe, ORIGIN).createPayment({
        idempotencyKey: 'k',
        amountMinor: 1000,
        currency: 'GBP',
        orderId: 'o',
        orderNumber: 'FO-1',
        payBy: new Date(),
        locale: undefined,
      }),
    ).rejects.toMatchObject({ code: 'currency_unsupported' });
    expect(fake.state.calls).toBe(before);
  });
});

describe('page de paiement hébergée', () => {
  it('s’ouvre au montant du serveur, une seule fois', async () => {
    const client = await buyer('ouvre');
    const placed = await placeOrder(client);
    const reply = await pay(client, placed.id, 'en');
    expect(reply.status).toBe(201);
    const started = dataOf<Started>(reply);
    const session = fake.sessions.at(-1)!;
    expect(started).toMatchObject({
      url: `https://checkout.stripe.test/${session.id}`,
      path: `commandes/${placed.id}/paiement`,
      sandbox: false,
    });
    const { rows } = await h.owner.query<{ placed: number; number: string }>(
      'SELECT floor(extract(epoch FROM placed_at))::int AS placed, number FROM orders WHERE id = $1',
      [placed.id],
    );
    expect(session.params).toMatchObject({
      'line_items[0][price_data][unit_amount]': String(placed.total),
      'line_items[0][price_data][currency]': 'eur',
      'line_items[0][price_data][product_data][name]': `Fanours ${rows[0]!.number}`,
      success_url: `${ORIGIN}/en/commandes/${placed.id}/paiement`,
      cancel_url: `${ORIGIN}/en/commandes/${placed.id}`,
      locale: 'en',
    });
    // La page reste ouverte 31 minutes après l'échéance de la commande.
    expect(Math.abs(Number(session.params['expires_at']) - rows[0]!.placed - 5460)).toBeLessThan(2);

    const count = fake.sessions.length;
    expect(dataOf<Started>(await pay(client, placed.id)).paymentId).toBe(started.paymentId);
    expect(fake.sessions).toHaveLength(count);
    expect(await status(client, placed.id)).toMatchObject({
      sandbox: false,
      testMode: true,
      payment: { status: 'pending', amountMinor: placed.total },
    });
    expect((await client.get(`/v1/sandbox/payments/${started.paymentId}`)).status).toBe(404);
    const simulated = await client.post(`/v1/sandbox/payments/${started.paymentId}`, {
      outcome: 'succeed',
    });
    expect(simulated.status).toBe(404);
    const stored = await h.owner.query(
      'SELECT provider, method, provider_payment_id FROM payment WHERE id = $1',
      [started.paymentId],
    );
    expect(stored.rows[0]).toEqual({
      provider: 'stripe',
      method: 'card',
      provider_payment_id: session.id,
    });
  });

  it('renvoie vers le résultat quand la page est déjà fermée', async () => {
    const { client, placed, session } = await opened('fermee');
    session.status = 'complete';
    const again = dataOf<Started>(await pay(client, placed.id));
    expect(again.url).toBeUndefined();
    expect(again.path).toBe(`commandes/${placed.id}/paiement`);
  });

  it('répond « indisponible » quand Stripe est en panne, sans rien écrire', async () => {
    const client = await buyer('panne');
    const placed = await placeOrder(client);
    fake.state.down = true;
    const reply = await pay(client, placed.id);
    fake.state.down = false;
    expect(reply.status).toBe(502);
    expect(reply.body.error.code).toBe('upstream_unavailable');
    expect((await status(client, placed.id)).payment).toBeNull();
    expect(h.logs.join()).toContain('StripeRequestFailed_500');
  });
});

describe('message signé', () => {
  it('seul dit « payé », une seule fois', async () => {
    const { client, placed, session } = await opened('paie');
    session.status = 'complete';
    const event = fake.record('checkout.session.completed', fake.sessionObject(session));
    const raw = JSON.stringify(event);

    expect((await deliver(event, 't=1,v1=00')).status).toBe(401);
    expect((await deliver(event, stripeSignature(raw, 1_700_000_000))).status).toBe(401);
    // La signature du bac à sable n'ouvre rien.
    const forged = sign(STRIPE_SECRET, raw, Math.floor(Date.now() / 1000));
    expect((await deliver(event, forged, 'x-payment-signature')).status).toBe(401);
    expect((await status(client, placed.id)).orderStatus).toBe('pending_payment');

    expect(await deliver(event)).toMatchObject({ body: { data: { duplicate: false } } });
    expect(await deliver(event)).toMatchObject({ body: { data: { duplicate: true } } });
    expect(await status(client, placed.id)).toMatchObject({
      orderStatus: 'paid',
      payment: { status: 'succeeded' },
    });
    const receipt = await h.owner.query<{ test: boolean }>(
      `SELECT (snapshot->>'test')::boolean AS test FROM invoice WHERE order_id = $1`,
      [placed.id],
    );
    expect(receipt.rows).toEqual([{ test: true }]);
    // Ni courriel ni nom : seul le résumé traduit est gardé.
    const kept = await h.owner.query<{ raw_payload: unknown }>(
      'SELECT raw_payload FROM payment_event WHERE provider_event_id = $1',
      [event.id],
    );
    expect(kept.rows[0]!.raw_payload).toEqual({
      id: event.id,
      type: 'payment.succeeded',
      data: { reference: session.id, amountMinor: placed.total, currency: 'EUR' },
    });
  });

  it('accuse réception d’un type non suivi sans l’inscrire', async () => {
    // Plus de 16 Ko : la limite commune ne vaut pas pour les messages du prestataire.
    const event = fake.record('customer.created', { id: 'cus_1', description: 'x'.repeat(20_000) });
    expect(await deliver(event)).toMatchObject({ status: 200 });
    const kept = await h.owner.query('SELECT 1 FROM payment_event WHERE provider_event_id = $1', [
      event.id,
    ]);
    expect(kept.rowCount).toBe(0);
  });

  it('rend le stock quand la page expire', async () => {
    const before = await reserved();
    const { client, placed, session } = await opened('expire');
    await deliver(fake.record('checkout.session.expired', fake.sessionObject(session, 'unpaid')));
    expect((await status(client, placed.id)).orderStatus).toBe('payment_failed');
    expect(await reserved()).toBe(before);
  });

  it('attend la confirmation d’un moyen de paiement différé', async () => {
    const { client, placed, session } = await opened('differe');
    await deliver(fake.record('checkout.session.completed', fake.sessionObject(session, 'unpaid')));
    expect((await status(client, placed.id)).orderStatus).toBe('payment_processing');
    await deliver(
      fake.record('checkout.session.async_payment_succeeded', fake.sessionObject(session)),
    );
    expect((await status(client, placed.id)).orderStatus).toBe('paid');
  });
});

describe('remboursement et rapprochement', () => {
  it('rembourse une fois, confirme par message, puis signale un échec tardif', async () => {
    const { client, placed, session } = await opened('rembourse');
    session.status = 'complete';
    await deliver(fake.record('checkout.session.completed', fake.sessionObject(session)));
    const first = await staff(h, 'finance1@example.test', 'finance_manager');
    const second = await staff(h, 'finance2@example.test', 'finance_manager');
    const half = Math.floor(placed.total / 2);
    const approval = dataOf<{ id: string }>(
      await first.post(`/v1/admin/orders/${placed.id}/refunds`, {
        amountMinor: half,
        reason: 'Essai',
      }),
    ).id;
    await second.post(`/v1/admin/refunds/approvals/${approval}/approve`, {});
    const count = fake.refunds.length;
    expect((await first.post(`/v1/admin/refunds/approvals/${approval}/execute`, {})).status).toBe(
      200,
    );
    const refund = fake.refunds.at(-1)!;
    expect(fake.refunds).toHaveLength(count + 1);
    expect(refund.params).toMatchObject({
      payment_intent: `pi_${session.id}`,
      amount: String(half),
    });
    // Rien n'est « remboursé » avant le message de Stripe ; un renvoi ne recrée rien.
    expect((await status(client, placed.id)).refundedMinor).toBe(0);
    const id = refund.params['metadata[refund_id]']!;
    expect((await first.post(`/v1/admin/refunds/${id}/send`, {})).status).toBe(200);
    expect(fake.refunds).toHaveLength(count + 1);

    await deliver(fake.record('refund.created', fake.refundObject(refund)));
    expect(await status(client, placed.id)).toMatchObject({
      orderStatus: 'partially_refunded',
      refundedMinor: half,
    });
    const failed = fake.record('refund.failed', fake.refundObject(refund, 'failed'));
    await deliver(failed);
    const result = await h.owner.query<{ processing_result: string }>(
      'SELECT processing_result FROM payment_event WHERE provider_event_id = $1',
      [failed.id],
    );
    expect(result.rows[0]!.processing_result).toBe('refund_failed');
    expect(h.logs.join()).toMatch(/"result":"refund_failed"/);
  });

  it('montre au rapprochement un encaissement dont le message s’est perdu', async () => {
    const lost = await opened('perdu');
    fake.record('checkout.session.completed', fake.sessionObject(lost.session));
    const finance = await staff(h, 'rapproche@example.test', 'finance_manager');
    const day = new Date().toISOString().slice(0, 10);
    const run = await finance.post('/v1/admin/finance/reconciliations', { day });
    expect(run.status).toBe(200);
    const { lines } = dataOf<{ lines: { reference: string; status: string }[] }>(
      await finance.get('/v1/admin/finance/reconciliations/lines'),
    );
    expect(lines.filter((line) => line.reference === lost.session.id)).toMatchObject([
      { status: 'missing_internal' },
    ]);
    expect(lines.filter((line) => line.status === 'missing_provider')).toEqual([]);
    expect((await status(lost.client, lost.placed.id)).orderStatus).toBe('pending_payment');
  });

  it('rapproche un encaissement daté de la veille chez Stripe', async () => {
    const { rows } = await h.owner.query<{ reference: string; minor: number; day: string }>(
      `SELECT provider_payment_id AS reference, minor_units(amount, currency::text)::int AS minor,
              (paid_at AT TIME ZONE 'UTC' - interval '1 day')::date::text AS day
         FROM payment WHERE provider = 'stripe' AND paid_at IS NOT NULL LIMIT 1`,
    );
    const paid = rows[0]!;
    const { differences } = await reconcileDay(createDb(h.appPool), paid.day, {
      provider: 'stripe',
      statement: [
        { reference: paid.reference, kind: 'payment', currency: 'EUR', minor: paid.minor },
      ],
    });
    expect(differences).toBe(0);
  });
});
