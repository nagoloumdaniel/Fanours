import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { createDb, seedDemoCatalog } from '@fanours/db';
import { dataOf, staff } from './catalog-support.js';
import { PASSWORD, registerVerified, type Client, type Harness } from './support.js';

export { createDb };

export const address = (country: string) => ({
  recipient: 'Cliente d’essai',
  line1: '1 rue Fictive',
  city: 'Ville',
  country,
  phone: '+000 000 000',
});

/** Catalogue fictif et deux personnes de l'équipe commerciale. */
export async function quoteWorld(h: Harness) {
  const { rows } = await h.owner.query<{ name: string }>('SELECT current_database() AS name');
  await h.owner.query(`ALTER DATABASE "${rows[0]!.name}" SET fanours.local_database = 'on'`);
  const url = h.owner.options.connectionString!;
  await seedDemoCatalog(url, {
    APP_ENV: 'local',
    DATABASE_URL: url,
    DATABASE_MIGRATION_URL: url,
  });
  const found = await h.owner.query<{ id: string }>(
    `SELECT id FROM product_variant WHERE sku = 'DEMO-TASSE-STD'`,
  );
  return {
    variantId: found.rows[0]!.id,
    author: await staff(h, 'vente-a@example.test', 'order_manager'),
    sender: await staff(h, 'vente-b@example.test', 'order_manager'),
  };
}

export async function requested(h: Harness, name: string, variantId: string, country = 'FR') {
  const email = `${name}@example.test`;
  const client = await registerVerified(h, email);
  await client.post('/v1/auth/signin', { email, password: PASSWORD });
  await client.post('/v1/cart/lines', { variantId, quantity: 24 });
  const made = await client.post('/v1/quote-requests', {
    idempotencyKey: randomUUID(),
    shippingAddress: address(country),
  });
  expect(made.status).toBe(201);
  return { client, ...dataOf<{ id: string; number: string }>(made) };
}

export const offer = (variantId: string, extra: Record<string, unknown> = {}) => ({
  lines: [{ variantId, quantity: 48, unitAmountMinor: 200 }],
  shippingMinor: 5000,
  incoterm: 'DAP',
  paymentTerms: 'Paiement à la commande',
  minDays: 15,
  maxDays: 30,
  validUntil: new Date(Date.now() + 7 * 86_400_000).toISOString(),
  reason: 'Première offre',
  ...extra,
});

/** Brouillon par une personne, envoi par une autre. */
export async function sendOffer(
  author: Client,
  sender: Client,
  id: string,
  body: ReturnType<typeof offer>,
): Promise<number> {
  const draft = await author.post(`/v1/admin/quote-requests/${id}/revisions`, body);
  expect(draft.status).toBe(201);
  const { revisionNo } = dataOf<{ revisionNo: number }>(draft);
  const sent = await sender.post(`/v1/admin/quote-requests/${id}/revisions/${revisionNo}/send`);
  expect(sent.status).toBe(200);
  return revisionNo;
}
