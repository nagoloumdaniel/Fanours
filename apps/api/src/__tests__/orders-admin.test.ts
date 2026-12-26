import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dataOf, staff } from './catalog-support.js';
import { registerVerified, startHarness, userIdOf, type Client, type Harness } from './support.js';

let h: Harness;
let manager: Client;
let support: Client;
let analyst: Client;
let catalog: Client;
let buyerId: string;

interface Page {
  orders: { id: string; number: string }[];
  next: string | null;
}
interface Detail {
  confidential: { notes: { body: string }[] } | null;
  actions: { transitions: { id: string }[]; cancel: boolean };
  status: string;
}

async function order(number: string, status: string): Promise<string> {
  const found = await h.owner.query<{ id: string }>(
    `INSERT INTO orders (number, user_id, status, currency, total_amount, idempotency_key,
       incoterm, sales_mode, destination_country, snapshot)
     VALUES ($1, $2, $3, 'EUR', 12.5, $4, 'DAP', 'wholesale', 'FR', $5) RETURNING id`,
    [number, buyerId, status, randomUUID(), { shippingAddress: { city: 'Lyon' } }],
  );
  return found.rows[0]!.id;
}

beforeAll(async () => {
  h = await startHarness();
  manager = await staff(h, 'om@example.test', 'order_manager');
  support = await staff(h, 'sup@example.test', 'support_agent');
  analyst = await staff(h, 'ana@example.test', 'analyst_readonly');
  catalog = await staff(h, 'cm@example.test', 'catalog_manager');
  await registerVerified(h, 'buyer@example.test');
  buyerId = await userIdOf(h, 'buyer@example.test');
});
afterAll(async () => {
  await h.stop();
});

describe('back-office des commandes', () => {
  it('liste par pages et filtre, sans accès hors rôle', async () => {
    await order('FO-2026-900001', 'paid');
    await order('FO-2026-900002', 'delivered');
    await order('FO-2026-900003', 'delivered');
    const first = dataOf<Page>(await manager.get('/v1/admin/orders?limit=2'));
    expect(first.orders).toHaveLength(2);
    const rest = dataOf<Page>(await manager.get(`/v1/admin/orders?limit=2&after=${first.next}`));
    expect(rest.orders.map((o) => o.number)).toEqual(['FO-2026-900001']);
    expect(rest.next).toBeNull();
    const filtered = dataOf<Page>(await manager.get('/v1/admin/orders?status=paid'));
    expect(filtered.orders).toHaveLength(1);
    expect((await manager.get('/v1/admin/orders?q=%25')).status).toBe(400);
    expect((await catalog.get('/v1/admin/orders')).status).toBe(403);
  });

  it('cache notes et adresses à qui lit seulement, et les montre à la gestion', async () => {
    const id = await order('FO-2026-900010', 'paid');
    const note = { body: 'Appeler avant la livraison' };
    expect((await manager.post(`/v1/admin/orders/${id}/notes`, note)).status).toBe(201);
    expect((await support.post(`/v1/admin/orders/${id}/notes`, note)).status).toBe(403);
    const seen = dataOf<Detail>(await manager.get(`/v1/admin/orders/${id}`));
    expect(seen.confidential?.notes[0]?.body).toBe(note.body);
    const hidden = await analyst.get(`/v1/admin/orders/${id}`);
    expect(dataOf<Detail>(hidden).confidential).toBeNull();
    expect(JSON.stringify(hidden.body)).not.toContain('Lyon');
  });

  it('n’applique qu’une transition prévue pour le rôle, et trace le refus', async () => {
    const id = await order('FO-2026-900020', 'delivered');
    const move = (client: Client, transitionId: string) =>
      client.post(`/v1/admin/orders/${id}/transitions`, { transitionId });
    expect((await move(manager, 'T20')).status).toBe(409);
    expect((await move(support, 'T21')).status).toBe(409);
    const offered = dataOf<Detail>(await support.get(`/v1/admin/orders/${id}`));
    expect(offered.actions.transitions.map((t) => t.id)).toEqual(['T20', 'T33']);
    expect((await move(support, 'T20')).status).toBe(200);
    expect(dataOf<Detail>(await support.get(`/v1/admin/orders/${id}`)).status).toBe('completed');
    const denied = await h.owner.query(
      `SELECT 1 FROM audit_log WHERE action = 'order.transition.denied' AND object_id = $1`,
      [id],
    );
    expect(denied.rowCount).toBe(2);
  });

  it('exporte en CSV pour les seuls rôles autorisés', async () => {
    const reply = await manager.post('/v1/admin/orders/export', { status: 'paid' });
    expect(reply.status).toBe(200);
    const { csv } = dataOf<{ csv: string }>(reply);
    expect(csv.split('\r\n')[0]).toBe('number,created_at,status,country,currency,total_minor');
    expect(csv).toContain('FO-2026-900001');
    expect((await support.post('/v1/admin/orders/export', {})).status).toBe(403);
    expect(dataOf<{ truncated: boolean }>(reply).truncated).toBe(false);
    await h.owner.query(
      `INSERT INTO orders (number, user_id, status, currency, total_amount, idempotency_key,
         incoterm, sales_mode, destination_country, snapshot)
       SELECT 'FO-BULK-' || n, $1, 'paid', 'EUR', 1, gen_random_uuid(), 'DAP', 'wholesale', 'FR',
         '{}' FROM generate_series(1, 5000) n`,
      [buyerId],
    );
    const cut = await manager.post('/v1/admin/orders/export', {});
    expect(dataOf<{ truncated: boolean }>(cut).truncated).toBe(true);
  });
});
