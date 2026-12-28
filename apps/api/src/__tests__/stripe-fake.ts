// Faux Stripe : les seules routes appelées. Les messages sont signés ici.
import { createHmac, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export const STRIPE_SECRET = 'whsec_secret_de_test_0123456789';

export interface FakeSession {
  readonly id: string;
  /** Champs reçus à la création. */
  readonly params: Record<string, string>;
  status: 'open' | 'complete' | 'expired';
  readonly key: string;
}

export interface FakeRefund {
  readonly id: string;
  readonly params: Record<string, string>;
}

export async function startFakeStripe() {
  const sessions: FakeSession[] = [];
  const refunds: FakeRefund[] = [];
  const events: {
    id: string;
    type: string;
    created: number;
    livemode: boolean;
    data: { object: unknown };
  }[] = [];
  const state = { down: false, calls: 0 };

  const server = createServer((request, response) => {
    let raw = '';
    request.on('data', (chunk: Buffer) => (raw += chunk.toString()));
    request.on('end', () => {
      state.calls += 1;
      const send = (status: number, body: unknown) => {
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(JSON.stringify(body));
      };
      if (state.down) return send(500, { error: { type: 'api_error' } });
      const url = new URL(request.url!, 'http://localhost');
      const params = Object.fromEntries(new URLSearchParams(raw));
      const route = `${request.method} ${url.pathname}`;
      if (route === 'POST /v1/checkout/sessions') {
        const key = String(request.headers['idempotency-key']);
        // Comme Stripe : une clé déjà vue rend la même réponse.
        const seen = sessions.find((s) => s.key === key);
        if (seen) return send(200, { id: seen.id });
        const id = `cs_test_${sessions.length + 1}`;
        sessions.push({ id, params, status: 'open', key });
        return send(200, { id });
      }
      const session = sessions.find((s) => url.pathname === `/v1/checkout/sessions/${s.id}`);
      if (session) {
        return send(200, {
          status: session.status,
          url: session.status === 'open' ? `https://checkout.stripe.test/${session.id}` : null,
          payment_intent: session.status === 'complete' ? `pi_${session.id}` : null,
        });
      }
      const expired = sessions.find((s) => route === `POST /v1/checkout/sessions/${s.id}/expire`);
      if (expired) {
        if (expired.status !== 'open') return send(400, { error: { type: 'invalid_request' } });
        expired.status = 'expired';
        return send(200, { status: 'expired' });
      }
      if (route === 'GET /v1/refunds') {
        const data = refunds
          .filter((r) => r.params['payment_intent'] === url.searchParams.get('payment_intent'))
          .map((r) => ({ id: r.id, metadata: { refund_id: r.params['metadata[refund_id]'] } }));
        return send(200, { data });
      }
      if (route === 'POST /v1/refunds') {
        const id = `re_test_${refunds.length + 1}`;
        refunds.push({ id, params });
        return send(200, { id });
      }
      if (route === 'GET /v1/events') {
        const from = Number(url.searchParams.get('created[gte]'));
        const to = Number(url.searchParams.get('created[lt]'));
        const data = events.filter((e) => e.created >= from && e.created < to);
        return send(200, { data, has_more: false });
      }
      return send(404, { error: { code: 'resource_missing' } });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  /** Un événement tel que Stripe le garde, livré ou non. */
  const record = (type: string, object: unknown, at = Math.floor(Date.now() / 1000)) => {
    const event = {
      id: `evt_${randomUUID()}`,
      type,
      created: at,
      livemode: false,
      data: { object },
    };
    events.push(event);
    return event;
  };

  /** Objet « session » d'un message, au montant demandé à la création. */
  const sessionObject = (session: FakeSession, paymentStatus = 'paid') => ({
    id: session.id,
    mode: 'payment',
    payment_status: paymentStatus,
    amount_total: Number(session.params['line_items[0][price_data][unit_amount]']),
    currency: session.params['line_items[0][price_data][currency]'],
    metadata: { order_id: session.params['metadata[order_id]'] },
  });

  const refundObject = (refund: FakeRefund, status = 'succeeded', currency = 'eur') => ({
    id: refund.id,
    status,
    amount: Number(refund.params['amount']),
    currency,
    metadata: { refund_id: refund.params['metadata[refund_id]'] },
  });

  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    sessions,
    refunds,
    state,
    record,
    sessionObject,
    refundObject,
    stop: () => new Promise((resolve) => server.close(resolve)),
  };
}

export function stripeSignature(body: string, at = Math.floor(Date.now() / 1000)): string {
  const mac = createHmac('sha256', STRIPE_SECRET).update(`${at}.${body}`).digest('hex');
  return `t=${at},v1=${mac}`;
}
