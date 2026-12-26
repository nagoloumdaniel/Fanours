// Une commande payée, prête à être confirmée puis remise au transporteur.
import { expect } from 'vitest';
import { dataOf, staff } from './catalog-support.js';
import { offer, quoteWorld, requested, sendOffer } from './quote-support.js';
import { CARRIER_SECRET, ORIGIN, type Client, type Harness } from './support.js';
import { sign } from '../modules/payment/provider.js';

export async function shippingWorld(h: Harness) {
  const world = await quoteWorld(h);
  return {
    ...world,
    logistics: await staff(h, 'logistique@example.test', 'logistics_operator'),
    compliance: await staff(h, 'conformite@example.test', 'compliance_manager'),
    finance: await staff(h, 'finance@example.test', 'finance_manager'),
    reviewer: await staff(h, 'relecture@example.test', 'compliance_manager'),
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

/** Code SH proposé par une personne, confirmé par une autre. */
export async function classify(h: Harness, world: ShippingWorld, hsCode: string) {
  const { rows } = await h.owner.query<{ product_id: string }>(
    'SELECT product_id FROM product_variant WHERE id = $1',
    [world.variantId],
  );
  const made = await world.compliance.post('/v1/admin/hs-reviews', {
    productId: rows[0]!.product_id,
    hsCode,
    sourceUrl: 'https://douane.example.test/avis',
  });
  expect(made.status).toBe(201);
  const { id } = dataOf<{ id: string }>(made);
  const decided = await world.reviewer.post(`/v1/admin/hs-reviews/${id}/decision`, {
    decision: 'confirm',
    note: 'Avis relu',
  });
  expect(decided.status).toBe(200);
}

export interface ShipmentView {
  readonly order: { readonly incoterm: string };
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

/** Justificatif d'une commande, envoyé comme le navigateur : le fichier en corps brut. */
export async function uploadOrderDocument(
  h: Harness,
  by: Client,
  orderId: string,
  name: string,
  content = `%PDF-1.7 ${name}`,
) {
  const query = new URLSearchParams({ name, reference: 'REF-1', fileName: 'piece.pdf' });
  const response = await fetch(
    `${h.url}/v1/admin/orders/${orderId}/documents?${query.toString()}`,
    {
      method: 'POST',
      headers: {
        origin: ORIGIN,
        cookie: by.cookie,
        'x-csrf-token': by.csrf,
        'x-forwarded-for': by.ip,
        'content-type': 'application/pdf',
      },
      body: content,
    },
  );
  const body = (await response.json()) as { data?: { id: string } };
  return { status: response.status, id: body.data?.id ?? '' };
}
