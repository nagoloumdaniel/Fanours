// Contact public et file de tickets : anti-abus, notes internes, demande de remboursement.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dataOf, staff } from './catalog-support.js';
import { Client, registerVerified, startHarness, userIdOf, type Harness } from './support.js';

let h: Harness;
let support: Client;
let marketing: Client;
let orderTicket: string;

const message = (email: string, extra: Record<string, unknown> = {}) => ({
  email,
  subject: 'Une question',
  message: 'Bonjour, avez-vous des gobelets ?',
  locale: 'fr-FR',
  website: '',
  ...extra,
});

interface Ticket {
  id: string;
  subject: string | null;
  status: string;
  sla: { state: string };
}
const tickets = async (query = '') =>
  dataOf<{ tickets: Ticket[] }>(await support.get(`/v1/admin/support/tickets${query}`)).tickets;
const count = async () =>
  (await h.owner.query<{ n: number }>('SELECT count(*)::int AS n FROM dispute')).rows[0]!.n;

beforeAll(async () => {
  h = await startHarness();
  support = await staff(h, 'sup@example.test', 'support_agent');
  marketing = await staff(h, 'mkt@example.test', 'marketing_manager');
  await registerVerified(h, 'buyer@example.test');
  const order = await h.owner.query<{ id: string }>(
    `INSERT INTO orders (number, user_id, status, currency, total_amount, idempotency_key,
       incoterm, sales_mode, destination_country, snapshot, paid_at)
     VALUES ('FO-SUPPORT', $1, 'paid', 'EUR', '10', $2, 'DAP', 'wholesale', 'FR', '{}', now())
     RETURNING id`,
    [await userIdOf(h, 'buyer@example.test'), randomUUID()],
  );
  const orderId = order.rows[0]!.id;
  await h.owner.query(
    `INSERT INTO payment (order_id, provider, provider_payment_id, method, currency, amount,
       status, idempotency_key, paid_at)
     VALUES ($1, 'sandbox', 'sup-1', 'card', 'EUR', '10', 'succeeded', $2, now())`,
    [orderId, randomUUID()],
  );
  const made = await h.owner.query<{ id: string }>(
    `INSERT INTO dispute (order_id, category) VALUES ($1, 'damage') RETURNING id`,
    [orderId],
  );
  orderTicket = made.rows[0]!.id;
});
afterAll(async () => {
  await h.stop();
});

describe('contact public', () => {
  it('crée un ticket, ignore le piège à robots et limite par adresse', async () => {
    const visitor = new Client(h);
    expect((await visitor.post('/v1/contact', message('a@example.test'))).status).toBe(202);
    const before = await count();
    const bot = await visitor.post('/v1/contact', message('b@example.test', { website: 'x' }));
    expect(bot.status).toBe(202);
    expect(await count()).toBe(before);
    const statuses = [];
    for (let call = 0; call < 6; call += 1) {
      statuses.push((await visitor.post('/v1/contact', message(`c${call}@example.test`))).status);
    }
    expect(statuses).toContain(429);
    // Aucun e-mail automatique : le formulaire ne sert pas à écrire à un tiers.
    expect(h.mails.some((mail) => mail.to === 'a@example.test')).toBe(false);
  });

  it('refuse une autre origine', async () => {
    const reply = await new Client(h).post('/v1/contact', message('d@example.test'), {
      origin: 'https://evil.test',
    });
    expect(reply.status).toBe(403);
  });
});

describe('file de tickets', () => {
  it('répond par e-mail sans jamais y mettre la note interne', async () => {
    const found = (await tickets('?q=a@example.test'))[0]!;
    expect(found.sla.state).toBe('ok');
    const path = `/v1/admin/support/tickets/${found.id}`;
    await support.post(`${path}/replies`, { body: 'note secrète', internal: true });
    expect((await support.post(`${path}/replies`, { body: 'Oui.', internal: false })).status).toBe(
      200,
    );
    const sent = await h.owner.query<{ payload: { message: string } }>(
      `SELECT payload FROM email_delivery WHERE to_email = 'a@example.test'`,
    );
    expect(sent.rows.map((row) => row.payload.message)).toEqual(['Oui.']);
  });

  it('assigne et clôt', async () => {
    const found = (await tickets('?q=a@example.test'))[0]!;
    const path = `/v1/admin/support/tickets/${found.id}`;
    expect((await support.post(`${path}/assign`, { mine: true, priority: 'high' })).status).toBe(
      200,
    );
    expect((await tickets('?mine=true')).map((row) => row.id)).toEqual([found.id]);
    expect((await support.post(`${path}/close`, { reason: 'Répondu' })).status).toBe(200);
    expect((await support.post(`${path}/replies`, { body: 'x', internal: false })).status).toBe(
      409,
    );
  });

  it('refuse un rôle sans droit', async () => {
    expect((await marketing.get('/v1/admin/support/tickets')).status).toBe(403);
  });

  it('demande un remboursement une seule fois, sans rien rembourser', async () => {
    const path = `/v1/admin/support/tickets/${orderTicket}/refund-requests`;
    expect((await support.post(path, { amountMinor: 2000, reason: 'Trop' })).status).toBe(409);
    expect((await support.post(path, { amountMinor: 500, reason: 'Cassé' })).status).toBe(200);
    expect((await support.post(path, { amountMinor: 500, reason: 'Cassé' })).status).toBe(409);
    const done = await h.owner.query('SELECT 1 FROM refund');
    expect(done.rowCount).toBe(0);
    expect((await support.post('/v1/admin/orders/x/refunds', {})).status).not.toBe(200);
  });
});
