// Une commande payée, prête à être confirmée puis remise au transporteur.
import { expect } from 'vitest';
import { dataOf, staff } from './catalog-support.js';
import { offer, quoteWorld, requested, sendOffer } from './quote-support.js';
import { CARRIER_SECRET, type Client, type Harness } from './support.js';
import { sign } from '../modules/payment/provider.js';

export async function shippingWorld(h: Harness) {
  const world = await quoteWorld(h);
  return {
    ...world,
    logistics: await staff(h, 'logistique@example.test', 'logistics_operator'),
    compliance: await staff(h, 'conformite@example.test', 'compliance_manager'),
    finance: await staff(h, 'finance@example.test', 'finance_manager'),
  };
}
export type ShippingWorld = Awaited<ReturnType<typeof shippingWorld>>;

export async function paidOrder(h: Harness, world: ShippingWorld, name: string) {
  const made = await requested(h, name, world.variantId);
  await sendOffer(world.author, world.sender, made.id, offer(world.variantId));
  const accepted = await made.client.post(`/v1/quote-requests/${made.id}/accept`, {
    revisionNo: 1,
    acceptTerms: true,
    acknowledgeDeliveryCharges: true,
  });
  expect(accepted.status).toBe(201);
  const { id } = dataOf<{ id: string }>(accepted);
  const started = await made.client.post(`/v1/orders/${id}/payment`, {});
  const { paymentId } = dataOf<{ paymentId: string }>(started);
  const paid = await made.client.post(`/v1/sandbox/payments/${paymentId}`, { outcome: 'succeed' });
  expect(paid.status).toBe(200);
  return { client: made.client, id };
}

/** Fiche douanière saisie par la conformité (la revue du code SH la remplira). */
export async function classify(h: Harness, variantId: string, hsCode: string | null) {
  await h.owner.query(
    `INSERT INTO product_compliance
       (product_id, hs_code_validated, origin_country, reviewed_by, reviewed_at)
     SELECT v.product_id, $2, 'CN', u.id, now() FROM product_variant v, "user" u
      WHERE v.id = $1 AND u.email_normalized = 'conformite@example.test'
     ON CONFLICT (product_id, variant_id)
       DO UPDATE SET hs_code_validated = excluded.hs_code_validated`,
    [variantId, hsCode],
  );
}

export interface ShipmentView {
  readonly lines: readonly { readonly orderLineId: string; readonly quantity: number }[];
  readonly shipment: {
    readonly id: string;
    readonly status: string;
    readonly trackingNumber: string;
    readonly events: readonly unknown[];
  } | null;
}

export async function shipmentBody(world: ShippingWorld, orderId: string) {
  const view = dataOf<ShipmentView>(
    await world.logistics.get(`/v1/admin/orders/${orderId}/shipment`),
  );
  const party = { name: 'Vendeur fictif', address: '1 rue Fictive', country: 'CN' };
  return {
    exporter: party,
    declarant: { name: 'Déclarant fictif', country: 'FR' },
    packages: [
      {
        weightG: 50_000,
        lengthMm: 400,
        widthMm: 300,
        heightMm: 300,
        items: view.lines.map((line) => ({
          orderLineId: line.orderLineId,
          quantity: line.quantity,
        })),
      },
    ],
    attestedDocuments: [] as { name: string; reference: string }[],
  };
}

export const carrierMessage = (body: Record<string, unknown>, secret = CARRIER_SECRET) => {
  const raw = JSON.stringify(body);
  return { raw, signature: sign(secret, raw, Math.floor(Date.now() / 1000)) };
};

export async function deliver(client: Client, body: Record<string, unknown>) {
  const { signature } = carrierMessage(body);
  return client.post('/v1/webhooks/shipping', body, { 'x-shipping-signature': signature });
}
