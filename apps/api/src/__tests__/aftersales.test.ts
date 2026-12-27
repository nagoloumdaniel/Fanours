import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dataOf, staff } from './catalog-support.js';
import { classify, paidOrder, shipmentBody, shippingWorld } from './shipment-support.js';
import type { ShippingWorld } from './shipment-support.js';
import { startHarness, type Client, type Harness } from './support.js';

let h: Harness;
let world: ShippingWorld;
let client: Client;
let orderId: string;
let lineId: string;

beforeAll(async () => {
  h = await startHarness();
  world = await shippingWorld(h);
  ({ client, id: orderId } = await paidOrder(h, world, 'retour'));
  const found = await h.owner.query<{ id: string }>(
    'SELECT id FROM order_line WHERE order_id = $1',
    [orderId],
  );
  lineId = found.rows[0]!.id;
});
afterAll(async () => {
  await h.stop();
});

const asked = (quantity: number) => ({
  reason: 'Tasses fêlées à la réception',
  items: [{ orderLineId: lineId, quantity }],
});

async function delivered() {
  await world.sender.post(`/v1/admin/orders/${orderId}/confirm`);
  await classify(h, world, '691110');
  await world.logistics.post(
    `/v1/admin/orders/${orderId}/shipment`,
    await shipmentBody(world, orderId),
  );
  const view = dataOf<{ shipment: { id: string } }>(
    await world.logistics.get(`/v1/admin/orders/${orderId}/shipment`),
  );
  const path = `/v1/admin/shipments/${view.shipment.id}/sandbox-events`;
  expect((await world.logistics.post(path, { status: 'delivered' })).status).toBe(200);
}

describe('retours', () => {
  it('ne s’ouvrent qu’après la livraison, dans la limite des quantités', async () => {
    const path = `/v1/orders/${orderId}/returns`;
    expect((await client.post(path, asked(2))).status).toBe(409);
    await delivered();
    expect((await client.post(path, asked(49))).status).toBe(409);
    const both = await Promise.all([client.post(path, asked(30)), client.post(path, asked(30))]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    const stranger = await paidOrder(h, world, 'etranger');
    expect((await stranger.client.post(path, asked(1))).status).toBe(404);
    expect((await stranger.client.get(`/v1/orders/${orderId}/aftersales`)).status).toBe(404);
  });

  it('suivent les étapes, et « remboursé » exige un remboursement confirmé', async () => {
    const [first] = dataOf<{ id: string }[]>(await world.sender.get('/v1/admin/returns'));
    const path = `/v1/admin/returns/${first!.id}/status`;
    const move = (by: Client, status: string, note?: string) =>
      by.post(path, { status, ...(note ? { note } : {}) });
    expect((await move(client, 'authorized')).status).toBe(403);
    expect((await move(world.sender, 'refunded')).status).toBe(403);
    expect((await move(world.sender, 'inspected')).status).toBe(409);
    expect((await move(world.sender, 'rejected')).status).toBe(400);
    for (const status of ['authorized', 'received', 'inspected']) {
      expect((await move(world.sender, status)).status).toBe(200);
    }
    // Un remboursement d'un centime ne solde pas un retour.
    const second = await staff(h, 'finance2@example.test', 'finance_manager');
    const refunded = async (amountMinor: number) => {
      const asking = { amountMinor, reason: 'Retour accepté' };
      const made = await world.finance.post(`/v1/admin/orders/${orderId}/refunds`, asking);
      const approval = `/v1/admin/refunds/approvals/${dataOf<{ id: string }>(made).id}`;
      await second.post(`${approval}/approve`, {});
      return dataOf<{ id: string }>(await world.finance.post(`${approval}/execute`, {})).id;
    };
    const settle = (on: string, refundId?: string) =>
      world.finance.post(`/v1/admin/returns/${on}/status`, { status: 'refunded', refundId });
    const another = async (quantity: number) => {
      const made = await client.post(`/v1/orders/${orderId}/returns`, asked(quantity));
      const id = dataOf<{ id: string }>(made).id;
      for (const status of ['authorized', 'received', 'inspected']) {
        await world.sender.post(`/v1/admin/returns/${id}/status`, { status });
      }
      return id;
    };
    // Créés avant : une commande remboursée en entier n'ouvre plus de retour.
    const [second12, third6] = [await another(12), await another(6)];
    expect((await settle(first!.id)).status).toBe(400);
    const cent = await refunded(1);
    expect((await settle(first!.id, cent)).status).toBe(409);
    // 30 des 48 articles, payés 9600.
    const short = await refunded(5999);
    expect((await settle(first!.id, short)).status).toBe(409);
    const due = await refunded(6000 - 2400);
    expect((await settle(first!.id, due)).status).toBe(409);
    // Le même remboursement ne solde pas deux retours.
    expect((await settle(second12, due)).status).toBe(200);
    expect((await settle(third6, due)).status).toBe(409);
    expect((await move(world.sender, 'replaced')).status).toBe(200);
    expect((await move(world.sender, 'closed')).status).toBe(200);
    expect(dataOf(await client.get(`/v1/orders/${orderId}/aftersales`))).toMatchObject({
      returns: [
        { status: 'inspected', items: [{ quantity: 6 }] },
        { status: 'refunded', items: [{ quantity: 12 }] },
        { status: 'closed', items: [{ quantity: 30 }] },
      ],
    });
  });
});

describe('litiges', () => {
  it('gardent les notes internes à l’équipe et se closent avec un motif', async () => {
    const path = `/v1/orders/${orderId}/disputes`;
    const opened = await client.post(path, { category: 'damage', body: 'Deux tasses cassées' });
    expect(opened.status).toBe(201);
    const { id } = dataOf<{ id: string }>(opened);
    expect((await client.post(path, { category: 'damage', body: 'Encore' })).status).toBe(409);

    const admin = `/v1/admin/disputes/${id}`;
    expect((await client.post(`${admin}/escalate`, { team: 'logistics' })).status).toBe(403);
    expect((await world.sender.post(`${admin}/escalate`, { team: 'logistics' })).status).toBe(200);
    await world.sender.post(`${admin}/messages`, { body: 'Vu avec le dépôt', internal: true });
    await world.sender.post(`${admin}/messages`, { body: 'Nous revenons vers vous' });
    expect((await client.post(`/v1/disputes/${id}/messages`, { body: 'Merci' })).status).toBe(201);

    const seen = dataOf(await client.get(`/v1/orders/${orderId}/aftersales`));
    expect(seen).toMatchObject({ disputes: [{ status: 'escalated', category: 'damage' }] });
    expect(JSON.stringify(seen)).not.toContain('Vu avec le dépôt');
    expect(JSON.stringify(await world.sender.get('/v1/admin/disputes'))).toBeDefined();

    // Lire une commande ne donne ni les notes internes, ni l'adresse, ni l'identifiant fiscal.
    const { rows } = await h.owner.query<{ id: string }>(
      'SELECT quote_id AS id FROM orders WHERE id = $1',
      [orderId],
    );
    const quote = `/v1/admin/quote-requests/${rows[0]!.id}`;
    await world.sender.post(`${quote}/messages`, { body: 'Marge à revoir', internal: true });
    for (const role of ['support_agent', 'analyst_readonly']) {
      const reader = await staff(h, `${role}@example.test`, role);
      const shipment = await reader.get(`/v1/admin/orders/${orderId}/shipment`);
      expect(shipment.status).toBe(200);
      expect(JSON.stringify(shipment.body)).not.toContain('1 rue Fictive');
      expect(JSON.stringify(shipment.body)).not.toContain('dossier');
      // Le support traite les tickets : il lit les notes de litige, et rien d'autre.
      const disputes = JSON.stringify((await reader.get('/v1/admin/disputes')).body);
      expect(disputes.includes('Vu avec le dépôt')).toBe(role === 'support_agent');
      expect(JSON.stringify((await reader.get(quote)).body)).not.toContain('Marge à revoir');
    }
    for (const [path, secret] of [
      [`/v1/admin/orders/${orderId}/shipment`, '1 rue Fictive'],
      ['/v1/admin/disputes', 'Vu avec le dépôt'],
      [quote, 'Marge à revoir'],
    ] as const) {
      expect(JSON.stringify((await world.sender.get(path)).body)).toContain(secret);
    }

    expect((await world.sender.post(`${admin}/close`, {})).status).toBe(400);
    const closed = await world.sender.post(`${admin}/close`, { reason: 'Remplacement envoyé' });
    expect(closed.status).toBe(200);
    expect((await client.post(`/v1/disputes/${id}/messages`, { body: 'Et ?' })).status).toBe(409);
  });
});

describe('équipe', () => {
  const giveTo = (order: string, email: string) =>
    h.owner.query(
      `UPDATE orders SET user_id = (SELECT id FROM "user" WHERE email_normalized = $2)
        WHERE id = $1`,
      [order, email],
    );

  it('ne traite ni sa commande, ni son retour, ni son litige', async () => {
    const mine = await paidOrder(h, world, 'interne');
    const confirm = `/v1/admin/orders/${mine.id}/confirm`;
    await giveTo(mine.id, 'vente-b@example.test');
    expect((await world.sender.post(confirm)).status).toBe(403);
    await giveTo(mine.id, 'logistique@example.test');
    expect((await world.sender.post(confirm)).status).toBe(200);
    const shipment = `/v1/admin/orders/${mine.id}/shipment`;
    const body = await shipmentBody(world, mine.id);
    expect((await world.logistics.post(shipment, body)).status).toBe(403);

    const other = await paidOrder(h, world, 'interne-retour');
    const path = `/v1/orders/${other.id}/disputes`;
    const opened = await other.client.post(path, { category: 'delay', body: 'En retard' });
    const dispute = `/v1/admin/disputes/${dataOf<{ id: string }>(opened).id}`;
    await giveTo(other.id, 'vente-b@example.test');
    for (const [action, sent] of [
      ['messages', { body: 'Réglé', internal: false }],
      ['escalate', { team: 'finance' }],
      ['close', { reason: 'Réglé' }],
    ] as const) {
      expect((await world.sender.post(`${dispute}/${action}`, sent)).status).toBe(403);
    }
    await giveTo(orderId, 'vente-b@example.test');
    const [first] = dataOf<{ id: string; orderId: string }[]>(
      await world.sender.get('/v1/admin/returns'),
    );
    const move = await world.sender.post(`/v1/admin/returns/${first!.id}/status`, {
      status: 'authorized',
    });
    expect(move.status).toBe(403);
  });

  it('laisse une trace des événements simulés et des liens de documents', async () => {
    const { rows } = await h.owner.query<{ action: string }>(
      `SELECT action FROM audit_log WHERE action = 'shipment.simulated'`,
    );
    expect(rows).toHaveLength(1);
    const link = `/v1/admin/orders/${orderId}/shipment/documents/packing_list`;
    expect((await world.logistics.post(link, {})).status).toBe(200);
    const made = await h.owner.query(
      `SELECT 1 FROM audit_log WHERE action = 'shipment_document.link_created'`,
    );
    expect(made.rowCount).toBe(1);
  });
});

describe('volumes', () => {
  it('borne les messages et les demandes, et pagine les listes', async () => {
    const made = await paidOrder(h, world, 'bavarde');
    const disputes = `/v1/orders/${made.id}/disputes`;
    const opened = await made.client.post(disputes, { category: 'delay', body: 'En retard' });
    const { id } = dataOf<{ id: string }>(opened);
    await h.owner.query(
      `INSERT INTO dispute_message (dispute_id, author_id, body)
       SELECT $1, o.user_id, 'relance' FROM orders o, generate_series(1, 99) WHERE o.id = $2`,
      [id, made.id],
    );
    const more = await made.client.post(`/v1/disputes/${id}/messages`, { body: 'Encore' });
    expect(more.status).toBe(409);
    // L'équipe répond toujours.
    const reply = await world.sender.post(`/v1/admin/disputes/${id}/messages`, { body: 'Vu' });
    expect(reply.status).toBe(201);

    await h.owner.query(
      `INSERT INTO dispute (order_id, category, status, closing_reason)
       SELECT $1, 'other', 'closed', 'ancien' FROM generate_series(1, 49)`,
      [made.id],
    );
    const extra = await made.client.post(disputes, { category: 'damage', body: 'Cassé' });
    expect(extra.status).toBe(409);

    const page = async (path: string) => dataOf<unknown[]>(await world.sender.get(path));
    expect(await page('/v1/admin/disputes')).toHaveLength(50);
    expect((await page('/v1/admin/disputes?page=2')).length).toBeGreaterThan(0);
    expect(await page('/v1/admin/returns?page=2')).toEqual([]);
    expect((await world.sender.get('/v1/admin/returns?page=0')).status).toBe(400);
  });
});
