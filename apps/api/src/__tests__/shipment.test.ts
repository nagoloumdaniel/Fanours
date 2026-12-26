import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dataOf, staff } from './catalog-support.js';
import {
  carrierMessage,
  classify,
  deliver,
  paidOrder,
  shipmentBody,
  shippingWorld,
  type ShipmentView,
  type ShippingWorld,
  uploadOrderDocument,
} from './shipment-support.js';
import { startHarness, type Harness } from './support.js';

let h: Harness;
let world: ShippingWorld;

beforeAll(async () => {
  h = await startHarness();
  world = await shippingWorld(h);
});
afterAll(async () => {
  await h.stop();
});

const confirm = (id: string) => world.sender.post(`/v1/admin/orders/${id}/confirm`);
const dispatch = (id: string, body: unknown) =>
  world.logistics.post(`/v1/admin/orders/${id}/shipment`, body);
const view = async (id: string) =>
  dataOf<ShipmentView>(await world.logistics.get(`/v1/admin/orders/${id}/shipment`));
const orderStatus = async (id: string) =>
  (await h.owner.query<{ status: string }>('SELECT status FROM orders WHERE id = $1', [id]))
    .rows[0]!.status;

describe('expédition', () => {
  it('liste les commandes à traiter, pour l’équipe seulement', async () => {
    const { id, client } = await paidOrder(h, world, 'tableau');
    const found = dataOf<{ orders: { orderId: string; shipmentStatus: string | null }[] }>(
      await world.logistics.get('/v1/admin/shipments'),
    );
    expect(found.orders.find((row) => row.orderId === id)).toMatchObject({ shipmentStatus: null });
    expect((await client.get('/v1/admin/shipments')).status).toBe(403);
    expect((await view(id)).order).toMatchObject({ incoterm: 'DAP' });
  });

  it('reste bloquée tant que le dossier est incomplet, et ne crée rien', async () => {
    const { id } = await paidOrder(h, world, 'bloquee');
    const body = await shipmentBody(world, id);
    // Payée mais pas encore confirmée.
    expect((await dispatch(id, body)).status).toBe(409);
    expect((await world.logistics.post(`/v1/admin/orders/${id}/confirm`)).status).toBe(403);
    expect((await confirm(id)).status).toBe(200);

    const refused = await dispatch(id, body);
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatchObject({
      code: 'dispatch_blocked',
      details: { hs_not_confirmed: expect.any(String) as string },
    });

    await classify(h, world, '691110');
    const light = { ...body, packages: [{ ...body.packages[0]!, weightG: 1 }] };
    expect((await dispatch(id, light)).body.error).toMatchObject({
      details: { weight_incoherent: expect.any(String) as string },
    });
    const [parcel] = body.packages;
    const short = {
      ...body,
      packages: [{ ...parcel!, items: [{ ...parcel!.items[0]!, quantity: 1 }] }],
    };
    expect((await dispatch(id, short)).body.error).toMatchObject({
      details: { value_mismatch: expect.any(String) as string },
    });
    expect((await view(id)).shipment).toBeNull();
    expect(await orderStatus(id)).toBe('confirmed');
  });

  it('exige les documents que la règle ou le produit demandent', async () => {
    const { id } = await paidOrder(h, world, 'documents');
    await confirm(id);
    await classify(h, world, '691110');
    await h.owner.query(`UPDATE product_compliance SET required_documents = '{certificat-essai}'`);
    const body = await shipmentBody(world, id);
    expect((await dispatch(id, body)).body.error).toMatchObject({
      details: { missing_required_document: 'certificat-essai' },
    });
    // Un nom et une référence tapés ne prouvent rien.
    const typed = { attestedDocuments: [{ name: 'certificat-essai', reference: 'REF-1' }] };
    expect((await dispatch(id, { ...body, ...typed })).status).toBe(400);

    const bad = await uploadOrderDocument(h, world.logistics, id, 'certificat-essai', 'texte');
    expect(bad.status).toBe(400);
    const made = await uploadOrderDocument(h, world.logistics, id, 'certificat-essai');
    expect(made.status).toBe(201);
    // Déposé mais pas validé : toujours bloqué.
    expect((await dispatch(id, body)).status).toBe(409);
    const validate = `/v1/admin/order-documents/${made.id}/validate`;
    expect((await world.logistics.post(validate)).status).toBe(403);
    const own = await staff(h, 'auteur@example.test', 'super_admin');
    const mine = await uploadOrderDocument(h, own, id, 'autre-piece');
    expect((await own.post(`/v1/admin/order-documents/${mine.id}/validate`)).status).toBe(403);

    const link = `/v1/admin/order-documents/${made.id}/link`;
    expect((await world.logistics.post(link)).status).toBe(403);
    const { url } = dataOf<{ url: string }>(await world.compliance.post(link));
    const file = await fetch(`${h.url}${url}`);
    expect(await file.text()).toBe('%PDF-1.7 certificat-essai');
    expect((await world.compliance.post(validate)).status).toBe(200);
    expect((await world.compliance.post(validate)).status).toBe(409);
    expect((await dispatch(id, body)).status).toBe(201);
    const trail = await h.owner.query(
      `SELECT action FROM audit_log WHERE object_id = $1 ORDER BY id`,
      [made.id],
    );
    expect(trail.rows.map((row: { action: string }) => row.action)).toEqual([
      'order_document.uploaded',
      'order_document.read',
      'order_document.validated',
    ]);
    await h.owner.query(`UPDATE product_compliance SET required_documents = '{}'`);
  });

  it('part une seule fois, aux valeurs payées, et se suit malgré le désordre', async () => {
    const { client, id } = await paidOrder(h, world, 'suivie');
    await confirm(id);
    await classify(h, world, '691110');
    const body = await shipmentBody(world, id);
    const both = await Promise.all([dispatch(id, body), dispatch(id, body)]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await orderStatus(id)).toBe('shipped');
    const { shipment } = await view(id);
    expect(shipment).toMatchObject({ status: 'label_created' });
    const kept = await h.owner.query<{ total: string }>(
      `SELECT dossier->>'totalValueMinor' AS total FROM shipment WHERE order_id = $1`,
      [id],
    );
    expect(kept.rows[0]!.total).toBe('9600');

    const event = (eventId: string, status: string, hour: number) => ({
      id: eventId,
      trackingNumber: shipment!.trackingNumber,
      status,
      occurredAt: new Date(Date.UTC(2026, 0, 1, hour)).toISOString(),
    });
    const { raw } = carrierMessage(event('a', 'in_transit', 9));
    const forged = await world.logistics.post('/v1/webhooks/shipping', JSON.parse(raw), {
      'x-shipping-signature': carrierMessage(event('a', 'in_transit', 9), 'autre').signature,
    });
    expect(forged.status).toBe(401);

    expect((await deliver(client, event('a', 'action_required', 10))).status).toBe(200);
    expect(await orderStatus(id)).toBe('customs_action_required');
    // Arrivé après, survenu avant : sans effet sur l'état.
    await deliver(client, event('b', 'in_transit', 9));
    expect((await view(id)).shipment).toMatchObject({ status: 'action_required' });
    await deliver(client, event('c', 'delivered', 12));
    expect(await orderStatus(id)).toBe('delivered');
    await deliver(client, event('c', 'exception', 13));
    await deliver(client, event('d', 'exception', 13));
    expect((await view(id)).shipment).toMatchObject({ status: 'delivered' });
    expect((await view(id)).shipment!.events).toHaveLength(4);

    const mine = await client.get(`/v1/orders/${id}/shipment`);
    expect(dataOf(mine)).toMatchObject({ shipment: { status: 'delivered', sandbox: true } });
    expect(JSON.stringify(dataOf(mine))).not.toContain('dossier');
    const other = await paidOrder(h, world, 'curieuse');
    expect((await other.client.get(`/v1/orders/${id}/shipment`)).status).toBe(404);
    const told = await h.owner.query<{ type: string }>(
      `SELECT type FROM notification WHERE type LIKE 'shipment%' AND payload->>'orderId' = $1
       ORDER BY type`,
      [id],
    );
    expect(told.rows.map((row) => row.type)).toEqual([
      'shipment_action_required',
      'shipment_delivered',
      'shipment_dispatched',
    ]);
  });

  it('simule le suivi en bac à sable, par l’équipe seulement', async () => {
    const { client, id } = await paidOrder(h, world, 'simulee');
    await confirm(id);
    await classify(h, world, '691110');
    await dispatch(id, await shipmentBody(world, id));
    const { shipment } = await view(id);
    const path = `/v1/admin/shipments/${shipment!.id}/sandbox-events`;
    expect((await client.post(path, { status: 'in_transit' })).status).toBe(403);
    expect((await world.logistics.post(path, { status: 'in_transit' })).status).toBe(200);
    expect(await orderStatus(id)).toBe('in_transit');
  });
});
