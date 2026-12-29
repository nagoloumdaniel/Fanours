// Faux serveur et signatures calculées ici : rien n'est vérifié contre Stripe.
import { createHmac } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  readStripeEvent,
  STRIPE_API_VERSION,
  STRIPE_CURRENCIES,
  stripeFromEnv,
  verifyStripeSignature,
} from '../index.js';

const SECRET = 'whsec_secret_de_test_0123456789';
const KEY = 'sk_test_cle_de_test';
const NOW = 1_700_000_000;

const mac = (body: string, at: number, secret = SECRET) =>
  createHmac('sha256', secret).update(`${at}.${body}`).digest('hex');

interface Call {
  method: string;
  path: string;
  headers: Record<string, string | string[] | undefined>;
  params: URLSearchParams;
}
let calls: Call[] = [];
let answers: Record<string, (call: Call) => { status?: number; body: unknown }> = {};
let server: Server;
let baseUrl = '';

beforeAll(async () => {
  server = createServer((request, response) => {
    let raw = '';
    request.on('data', (chunk: Buffer) => (raw += chunk.toString()));
    request.on('end', () => {
      const url = new URL(request.url!, 'http://localhost');
      const call = {
        method: request.method!,
        path: url.pathname,
        headers: request.headers,
        params: request.method === 'GET' ? url.searchParams : new URLSearchParams(raw),
      };
      calls.push(call);
      const answer = answers[`${call.method} ${call.path}`]?.(call) ?? { status: 404, body: {} };
      response.writeHead(answer.status ?? 200, { 'content-type': 'application/json' });
      response.end(JSON.stringify(answer.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => void server.close());
beforeEach(() => {
  calls = [];
  answers = {};
});

const env = {
  appEnv: 'test',
  provider: 'stripe',
  apiKey: KEY,
  webhookSecret: SECRET,
};
const stripe = () => stripeFromEnv({ ...env, baseUrl })!;

describe('configuration', () => {
  it('reste absent sans configuration Stripe complète', () => {
    expect(stripeFromEnv({ ...env, provider: 'sandbox' })).toBeNull();
    expect(stripeFromEnv({ ...env, apiKey: 'x' })).toBeNull();
    expect(stripeFromEnv({ ...env, apiKey: undefined })).toBeNull();
    expect(stripeFromEnv({ ...env, webhookSecret: 'w'.repeat(16) })).toBeNull();
  });

  it('refuse une clé de production hors production', () => {
    for (const apiKey of ['sk_live_x', 'rk_live_x']) {
      for (const appEnv of ['local', 'test', 'staging']) {
        expect(() => stripeFromEnv({ ...env, appEnv, apiKey })).toThrow(/interdite/);
      }
      expect(stripeFromEnv({ ...env, appEnv: 'production', apiKey })?.isTest).toBe(false);
    }
    expect(stripeFromEnv(env)?.isTest).toBe(true);
  });

  it('accepte les six devises vendues, aucune autre', () => {
    expect([...STRIPE_CURRENCIES].sort()).toEqual(['CNY', 'EUR', 'JPY', 'USD', 'XAF', 'XOF']);
  });
});

describe('signature', () => {
  const body = '{"id":"evt_1"}';
  const check = (header: string | undefined, now = NOW) =>
    verifyStripeSignature(SECRET, body, header, now);

  it('accepte une signature v1 parmi plusieurs, dans les 5 minutes', () => {
    const header = `t=${NOW},v1=${'0'.repeat(64)},v1=${mac(body, NOW)},v0=abc`;
    expect(check(header)).toBe(true);
    expect(check(header, NOW + 300)).toBe(true);
    expect(check(header, NOW + 301)).toBe(false);
    expect(check(header, NOW - 301)).toBe(false);
  });

  it('refuse le reste', () => {
    expect(check(undefined)).toBe(false);
    expect(check('v1=abc')).toBe(false);
    expect(check(`t=${NOW},v0=${mac(body, NOW)}`)).toBe(false);
    expect(check(`t=${NOW},v1=${mac(`${body} `, NOW)}`)).toBe(false);
    expect(check(`t=${NOW},v1=${mac(body, NOW, 'whsec_autre')}`)).toBe(false);
    expect(check(`t=${NOW + 1},v1=${mac(body, NOW)}`)).toBe(false);
  });
});

const session = (extra: object = {}) => ({
  id: 'cs_test_1',
  mode: 'payment',
  payment_status: 'paid',
  amount_total: 1500,
  currency: 'xaf',
  metadata: { order_id: 'o-1' },
  ...extra,
});
const refundObject = (extra: object = {}) => ({
  id: 're_1',
  status: 'succeeded',
  amount: 500,
  currency: 'eur',
  metadata: { refund_id: 'r-1' },
  ...extra,
});
const event = (type: string, object: unknown, id = 'evt_1') => ({ id, type, data: { object } });

describe('messages', () => {
  it('traduit chaque événement attendu', () => {
    const paid = { reference: 'cs_test_1', amountMinor: 1500, currency: 'XAF' };
    const read = (type: string, extra?: object) => readStripeEvent(event(type, session(extra)));
    expect(read('checkout.session.completed')).toEqual({
      id: 'evt_1',
      type: 'payment.succeeded',
      data: paid,
    });
    expect(read('checkout.session.completed', { payment_status: 'unpaid' })).toMatchObject({
      type: 'payment.processing',
    });
    expect(read('checkout.session.async_payment_succeeded')).toMatchObject({
      type: 'payment.succeeded',
    });
    expect(read('checkout.session.async_payment_failed')).toMatchObject({ type: 'payment.failed' });
    expect(read('checkout.session.expired', { payment_status: 'unpaid' })).toMatchObject({
      type: 'payment.failed',
    });
    for (const type of ['refund.created', 'refund.updated']) {
      expect(readStripeEvent(event(type, refundObject()))).toMatchObject({
        type: 'refund.succeeded',
        data: { reference: 're_1', amountMinor: 500, currency: 'EUR' },
      });
    }
    for (const status of ['failed', 'canceled']) {
      expect(readStripeEvent(event('refund.updated', refundObject({ status })))).toMatchObject({
        type: 'refund.failed',
      });
    }
  });

  it('écarte ce qui ne vient pas de la boutique ou n’est pas attendu', () => {
    for (const ignored of [
      event('customer.created', {}),
      event('checkout.session.completed', session({ metadata: {} })),
      event('checkout.session.completed', session({ metadata: null })),
      event('checkout.session.completed', session({ mode: 'subscription' })),
      event('refund.created', refundObject({ metadata: {} })),
      event('refund.created', refundObject({ status: 'pending' })),
    ]) {
      expect(readStripeEvent(ignored)).toBe('ignored');
    }
  });

  it('n’annonce « payé » que si Stripe a encaissé', () => {
    for (const [type, payment_status] of [
      ['checkout.session.completed', 'no_payment_required'],
      ['checkout.session.async_payment_succeeded', 'unpaid'],
    ] as const) {
      expect(readStripeEvent(event(type, session({ payment_status })))).toBe('ignored');
    }
  });

  it('refuse un message de l’autre mode que la clé', () => {
    const send = (livemode: unknown) => {
      const body = JSON.stringify({ ...event('checkout.session.completed', session()), livemode });
      const at = Math.floor(Date.now() / 1000);
      return stripe().verifyWebhook(body, `t=${at},v1=${mac(body, at)}`);
    };
    expect(send(false)).toMatchObject({ type: 'payment.succeeded' });
    expect(send(true)).toBeNull();
    expect(send(undefined)).toBeNull();
  });

  it('refuse un message attendu mais illisible', () => {
    expect(readStripeEvent({})).toBeNull();
    expect(readStripeEvent(event('checkout.session.completed', { id: 'cs' }))).toBeNull();
    expect(
      readStripeEvent(event('checkout.session.completed', session({ amount_total: 0 }))),
    ).toBeNull();
  });
});

describe('appels', () => {
  const charge = {
    idempotencyKey: 'o-1:1',
    orderId: 'o-1',
    label: 'Fanours FO-2026-000001',
    amountMinor: 1500,
    currency: 'XAF',
    successUrl: 'https://shop.example/commandes/o-1/paiement',
    cancelUrl: 'https://shop.example/commandes/o-1',
    expiresAt: NOW,
    locale: 'fr' as const,
  };

  it('ouvre une page hébergée au montant du serveur, sans conversion', async () => {
    answers['POST /v1/checkout/sessions'] = () => ({ body: { id: 'cs_test_1' } });
    expect(await stripe().createSession(charge)).toEqual({ reference: 'cs_test_1' });
    const [sent] = calls;
    expect(sent!.headers).toMatchObject({
      authorization: `Bearer ${KEY}`,
      'stripe-version': STRIPE_API_VERSION,
      'idempotency-key': expect.stringMatching(/^fanours-session-o-1:1-[0-9a-f]{16}$/) as string,
    });
    expect(Object.fromEntries(sent!.params)).toEqual({
      mode: 'payment',
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': 'xaf',
      'line_items[0][price_data][unit_amount]': '1500',
      'line_items[0][price_data][product_data][name]': 'Fanours FO-2026-000001',
      'metadata[order_id]': 'o-1',
      'payment_intent_data[metadata][order_id]': 'o-1',
      client_reference_id: 'o-1',
      success_url: charge.successUrl,
      cancel_url: charge.cancelUrl,
      expires_at: String(NOW),
      locale: 'fr',
      'adaptive_pricing[enabled]': 'false',
    });
  });

  it('lie la clé d’idempotence aux paramètres de la page', async () => {
    answers['POST /v1/checkout/sessions'] = () => ({ body: { id: 'cs_test_1' } });
    await stripe().createSession(charge);
    await stripe().createSession(charge);
    await stripe().createSession({ ...charge, locale: 'en' });
    const [first, again, other] = calls.map((call) => call.headers['idempotency-key']);
    expect(again).toBe(first);
    expect(other).not.toBe(first);
  });

  describe('fermeture d’une page', () => {
    const route = 'POST /v1/checkout/sessions/cs_1/expire';
    const refused = { status: 400, body: { error: { type: 'invalid_request_error' } } };
    const state = (status: string) => () => ({ body: { status, url: null, payment_intent: null } });

    it('expire une page ouverte, sans clé d’idempotence', async () => {
      answers[route] = () => ({ body: { status: 'expired' } });
      expect(await stripe().closeSession('cs_1')).toBe('closed');
      expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([route]);
      // Une clé garderait une erreur passagère pendant 24 h.
      expect(calls[0]!.headers['idempotency-key']).toBeUndefined();
    });

    it('lit l’état quand Stripe refuse : fermée, ou déjà payée', async () => {
      answers[route] = () => refused;
      answers['GET /v1/checkout/sessions/cs_1'] = state('expired');
      expect(await stripe().closeSession('cs_1')).toBe('closed');
      answers['GET /v1/checkout/sessions/cs_1'] = state('complete');
      expect(await stripe().closeSession('cs_1')).toBe('paid');
    });

    it('tient pour fermée une page que Stripe ne connaît pas', async () => {
      expect(await stripe().closeSession('cs_1')).toBe('closed');
    });

    it('échoue quand la page reste ouverte', async () => {
      answers[route] = () => ({ status: 500, body: {} });
      answers['GET /v1/checkout/sessions/cs_1'] = state('open');
      await expect(stripe().closeSession('cs_1')).rejects.toMatchObject({
        name: 'StripeRequestFailed_500',
      });
    });
  });

  it('rend l’adresse d’une page encore ouverte seulement', async () => {
    let body: object = {
      status: 'open',
      url: 'https://checkout.stripe.com/c/x',
      payment_intent: null,
    };
    answers['GET /v1/checkout/sessions/cs_1'] = () => ({ body });
    expect(await stripe().pageUrl('cs_1')).toBe('https://checkout.stripe.com/c/x');
    body = { status: 'complete', url: null, payment_intent: 'pi_1' };
    expect(await stripe().pageUrl('cs_1')).toBeNull();
    // Une adresse sans chiffrement n'est jamais suivie.
    body = { status: 'open', url: 'http://ailleurs.example', payment_intent: null };
    await expect(stripe().pageUrl('cs_1')).rejects.toMatchObject({ name: 'StripeResponseInvalid' });
  });

  it('rembourse une seule fois, même après la fin de la clé d’idempotence', async () => {
    const sent: object[] = [];
    answers['GET /v1/checkout/sessions/cs_1'] = () => ({
      body: { status: 'complete', url: null, payment_intent: 'pi_1' },
    });
    answers['GET /v1/refunds'] = () => ({ body: { data: sent, has_more: false } });
    answers['POST /v1/refunds'] = (call) => {
      sent.push({ id: 're_1', metadata: { refund_id: call.params.get('metadata[refund_id]') } });
      return { body: { id: 're_1' } };
    };
    const asked = { session: 'cs_1', refundId: 'r-1', amountMinor: 500 };
    expect(await stripe().refund(asked)).toEqual({ reference: 're_1' });
    expect(await stripe().refund(asked)).toEqual({ reference: 're_1' });
    const posts = calls.filter((call) => call.method === 'POST');
    expect(posts).toHaveLength(1);
    expect(posts[0]!.headers['idempotency-key']).toBe('fanours-refund-r-1');
    expect(Object.fromEntries(posts[0]!.params)).toEqual({
      payment_intent: 'pi_1',
      amount: '500',
      'metadata[refund_id]': 'r-1',
    });
  });

  it('lit tous les mouvements confirmés d’un jour, page après page', async () => {
    answers['GET /v1/events'] = (call) =>
      call.params.get('starting_after') === null
        ? {
            body: {
              has_more: true,
              data: [
                event('checkout.session.completed', session(), 'evt_1'),
                event(
                  'checkout.session.completed',
                  session({ id: 'cs_2', payment_status: 'unpaid' }),
                  'evt_2',
                ),
              ],
            },
          }
        : {
            body: {
              has_more: false,
              data: [
                // Fait depuis le tableau de bord : l'argent est sorti, il doit se voir.
                event('refund.created', refundObject({ metadata: {} }), 'evt_3'),
              ],
            },
          };
    expect(await stripe().movements('2026-12-26')).toEqual([
      { reference: 'cs_test_1', kind: 'payment', currency: 'XAF', minor: 1500 },
      { reference: 're_1', kind: 'refund', currency: 'EUR', minor: 500 },
    ]);
    const from = Date.parse('2026-12-26T00:00:00Z') / 1000;
    expect(calls[0]!.params.get('created[gte]')).toBe(String(from));
    expect(calls[0]!.params.get('created[lt]')).toBe(String(from + 86_400));
    expect(calls[0]!.params.getAll('types[]')).toContain('refund.updated');
    expect(calls[1]!.params.get('starting_after')).toBe('evt_2');
    expect(calls[0]!.headers['idempotency-key']).toBeUndefined();
  });

  it('nomme l’échec par le statut et le code, sans rien recopier', async () => {
    answers['POST /v1/checkout/sessions'] = () => ({
      status: 400,
      body: { error: { code: 'amount_too_small', message: `refusé ${KEY}` } },
    });
    const failed = await stripe()
      .createSession(charge)
      .catch((error: Error) => error);
    expect(failed).toMatchObject({ name: 'StripeRequestFailed_400_amount_too_small' });
    expect(JSON.stringify([failed, (failed as Error).message])).not.toContain(KEY);
    await expect(
      stripeFromEnv({ ...env, baseUrl: 'http://127.0.0.1:1' })!.createSession(charge),
    ).rejects.toMatchObject({ name: 'StripeRequestFailed_network' });
  });
});
