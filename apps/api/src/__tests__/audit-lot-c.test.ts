// Correctifs de l'audit du lot C : notes internes, abus du contact, comptes, stock, redirections.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dataOf, draftProduct, idOf, staff } from './catalog-support.js';
import {
  Client,
  PASSWORD,
  registerVerified,
  signIn,
  startHarness,
  type Harness,
} from './support.js';
import { userIdOf } from './support.js';

let h: Harness;
let agent: Client;
let manager: Client;
let marketing: Client;
let compliance: Client;
let other: Client;
let logistics: Client;
let buyer: Client;
let orderId: string;
let ticket: string;

const audits = async (action: string) =>
  (
    await h.owner.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM audit_log WHERE action = $1',
      [action],
    )
  ).rows[0]!.n;

beforeAll(async () => {
  h = await startHarness();
  agent = await staff(h, 'c-sup@example.test', 'support_agent');
  manager = await staff(h, 'c-cmd@example.test', 'order_manager');
  marketing = await staff(h, 'c-mkt@example.test', 'marketing_manager');
  compliance = await staff(h, 'c-conf@example.test', 'compliance_manager');
  other = await staff(h, 'c-conf2@example.test', 'compliance_manager');
  logistics = await staff(h, 'c-log@example.test', 'logistics_operator');
  await registerVerified(h, 'c-buyer@example.test');
  buyer = (await signIn(h, 'c-buyer@example.test')).client;
  const order = await h.owner.query<{ id: string }>(
    `INSERT INTO orders (number, user_id, status, currency, total_amount, idempotency_key,
       incoterm, sales_mode, destination_country, snapshot, paid_at)
     VALUES ('FO-LOTC', $1, 'paid', 'EUR', '10', $2, 'DAP', 'wholesale', 'FR', '{}', now())
     RETURNING id`,
    [await userIdOf(h, 'c-buyer@example.test'), randomUUID()],
  );
  orderId = order.rows[0]!.id;
  const made = await h.owner.query<{ id: string }>(
    `INSERT INTO dispute (order_id, category) VALUES ($1, 'damage') RETURNING id`,
    [orderId],
  );
  ticket = made.rows[0]!.id;
});
afterAll(async () => {
  await h.stop();
});

const messagesSeenBy = async (who: Client) =>
  dataOf<{ messages: { internal: boolean }[] }>(
    await who.get(`/v1/admin/support/tickets/${ticket}`),
  ).messages;

describe('notes internes (M1) et réponses tracées (F6)', () => {
  it('écrit la note, la montre à qui traite les tickets, sans ouvrir le reste', async () => {
    const note = { body: 'Acheteur à surveiller', internal: true };
    expect((await agent.post(`/v1/admin/support/tickets/${ticket}/replies`, note)).status).toBe(
      200,
    );
    expect(await audits('dispute.replied')).toBe(1);
    expect(await messagesSeenBy(agent)).toHaveLength(1);
    expect(await messagesSeenBy(manager)).toHaveLength(1);
    const listed = dataOf<{ messages: unknown[] }[]>(await agent.get('/v1/admin/disputes'));
    expect(listed[0]!.messages).toHaveLength(1);
    // Ni adresse, ni identifiant fiscal, ni notes de commande.
    const order = dataOf<{ confidential: unknown }>(await agent.get(`/v1/admin/orders/${orderId}`));
    expect(order.confidential).toBeNull();
  });

  it('la cache à un membre de l’équipe sur sa propre commande', async () => {
    const mine = await h.owner.query<{ id: string }>(
      `UPDATE orders SET user_id = $1 WHERE id = $2 RETURNING id`,
      [await userIdOf(h, 'c-cmd@example.test'), orderId],
    );
    expect(mine.rowCount).toBe(1);
    expect(await messagesSeenBy(manager)).toEqual([]);
    const listed = dataOf<{ messages: unknown[] }[]>(await manager.get('/v1/admin/disputes'));
    expect(listed[0]!.messages).toEqual([]);
  });
});

describe('son propre dossier après un changement d’adresse (M1)', () => {
  it('reste le sien : ni notes internes ni traitement', async () => {
    const requester = await staff(h, 'c-parti@example.test', 'support_agent');
    const userId = await userIdOf(h, 'c-parti@example.test');
    expect((await requester.post('/v1/account/deletion', { password: PASSWORD })).status).toBe(202);
    const found = await h.owner.query<{ id: string }>(
      'SELECT id FROM dispute WHERE account_id = $1',
      [userId],
    );
    const id = found.rows[0]!.id;
    await h.owner.query(
      `INSERT INTO dispute_message (dispute_id, author_id, body, internal)
       VALUES ($1, $2, 'Note', true)`,
      [id, await userIdOf(h, 'c-sup@example.test')],
    );
    await h.owner.query(
      `UPDATE "user" SET email = 'c-neuf@example.test', email_normalized = 'c-neuf@example.test' WHERE id = $1`,
      [userId],
    );
    const seen = dataOf<{ messages: { internal: boolean }[] }>(
      await requester.get(`/v1/admin/support/tickets/${id}`),
    );
    expect(seen.messages.filter((message) => message.internal)).toEqual([]);
    const taken = await requester.post(`/v1/admin/support/tickets/${id}/assign`, {
      mine: true,
      priority: 'normal',
    });
    expect(taken.status).toBe(403);
  });
});

describe('contact public (F1)', () => {
  it('écrit le message quel que soit le nombre de dossiers ouverts, et refuse à voix haute', async () => {
    const send = () =>
      new Client(h).post('/v1/contact', {
        email: 'cible@example.test',
        subject: 'Une question',
        message: 'Bonjour',
        locale: 'fr-FR',
        website: '',
      });
    await h.owner.query(
      `INSERT INTO dispute (source, category, contact_email, subject, locale)
       SELECT 'contact', 'other', 'cible@example.test', 'Sujet fictif', 'fr-FR' FROM generate_series(1, 20)`,
    );
    const count = async () =>
      (await h.owner.query<{ n: number }>('SELECT count(*)::int AS n FROM dispute')).rows[0]!.n;
    const before = await count();
    for (let sent = 0; sent < 3; sent += 1) expect((await send()).status).toBe(202);
    expect(await count()).toBe(before + 3);
    // Limite par e-mail : réponse visible, identique pour toute adresse.
    expect((await send()).status).toBe(429);
    expect(await count()).toBe(before + 3);
  });
});

describe('compte (F2, F6)', () => {
  it('rattache la demande de suppression au compte et trace l’export', async () => {
    expect((await buyer.post('/v1/account/deletion', { password: PASSWORD })).status).toBe(202);
    expect((await buyer.post('/v1/account/deletion', { password: PASSWORD })).status).toBe(202);
    const userId = await userIdOf(h, 'c-buyer@example.test');
    const found = await h.owner.query<{ id: string }>(
      `SELECT id FROM dispute WHERE source = 'account_deletion' AND account_id = $1`,
      [userId],
    );
    expect(found.rowCount).toBe(1);
    const seen = await agent.get(`/v1/admin/support/tickets/${found.rows[0]!.id}`);
    expect(dataOf<{ accountId: string }>(seen).accountId).toBe(userId);
    expect((await buyer.post('/v1/account/export', { password: PASSWORD })).status).toBe(200);
    expect(await audits('user.data_exported')).toBe(1);
  });
});

describe('correction de stock (F3)', () => {
  it('additionne les articles d’une même personne sur 24 h', async () => {
    const catalog = await staff(h, 'c-cat@example.test', 'catalog_manager');
    const first = (await draftProduct(catalog, 'LOTC-1')).variantId;
    const second = (await draftProduct(catalog, 'LOTC-2')).variantId;
    const warehouseId = idOf(
      await logistics.post('/v1/admin/warehouses', { code: 'GZ-C', name: 'Essai', country: 'CN' }),
    );
    const adjust = (variantId: string) =>
      logistics.post('/v1/admin/stock/adjustments', {
        variantId,
        warehouseId,
        delta: 600,
        reason: 'réception',
        idempotencyKey: randomUUID(),
      });
    await h.owner.query(`UPDATE session SET mfa_verified_at = now() - interval '1 hour'
      WHERE user_id = (SELECT id FROM "user" WHERE email_normalized = 'c-log@example.test')`);
    expect((await adjust(first)).status).toBe(201);
    const refused = await adjust(second);
    expect(refused.body.error.code).toBe('mfa_required');
  });
});

describe('redirections (F4)', () => {
  const add = (from: string, to: string) =>
    marketing.post('/v1/admin/content/redirects', { from, to });

  it('refuse de détourner une page de l’application', async () => {
    for (const from of ['/fr', '/fr/contact', '/en/catalogue', '/fr/mentions-legales']) {
      expect((await add(from, '/fr/pages/ailleurs')).status, from).toBe(400);
    }
  });

  it('n’accepte qu’une des deux créations qui feraient une boucle', async () => {
    const replies = await Promise.all([
      add('/fr/pages/aller', '/fr/pages/retour'),
      add('/fr/pages/retour', '/fr/pages/aller'),
    ]);
    expect(replies.map((entry) => entry.status).sort()).toEqual([201, 409]);
  });
});

describe('vérification du journal (F5)', () => {
  it('limite chaque personne sans priver les autres', async () => {
    const verify = (who: Client) => who.get('/v1/admin/audit-log/verify');
    expect((await verify(compliance)).status).toBe(200);
    expect((await verify(compliance)).status).toBe(200);
    expect((await verify(compliance)).status).toBe(429);
    expect((await verify(other)).status).toBe(200);
  });
});

describe('page éditoriale en trois langues', () => {
  const big = (indexable = true) => ({
    indexable,
    translations: ['fr-FR', 'en', 'zh-CN'].map((locale) => ({
      locale,
      title: 'Titre',
      body: '关'.repeat(10_000),
      metaTitle: null,
      metaDescription: null,
    })),
  });

  it('accepte le corps complet pour qui a le droit, et rien de plus large ailleurs', async () => {
    const id = idOf(await marketing.post('/v1/admin/content/pages', { slug: 'longue' }));
    const url = `/v1/admin/content/pages/${id}`;
    expect((await marketing.call('PUT', url, big())).status).toBe(200);
    // Lu seulement après l'authentification et la permission.
    expect((await new Client(h).call('PUT', url, big())).status).toBe(401);
    expect((await agent.call('PUT', url, big())).status).toBe(403);
    const huge = { indexable: true, translations: [], filler: 'x'.repeat(200_000) };
    expect((await marketing.call('PUT', url, huge)).status).toBe(413);
    const elsewhere = await marketing.post('/v1/admin/content/pages', {
      slug: 'x'.repeat(20_000),
    });
    expect(elsewhere.status).toBe(413);
  });
});
