// Déclencheurs : ce qui part toujours, ce qui se coupe, et les balayages rejouables.
import { randomUUID } from 'node:crypto';
import { createDb, emailUser, sweepNotifications } from '@fanours/db';
import { createTranslator, SUPPORTED_LOCALES } from '@fanours/i18n';
import { NOTIFICATION_TYPES, TRIGGERS } from '@fanours/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dataOf, staff } from './catalog-support.js';
import {
  registerVerified,
  signIn,
  startHarness,
  userIdOf,
  type Client,
  type Harness,
} from './support.js';

let h: Harness;
let buyer: Client;
let buyerId: string;

const count = async (table: 'notification' | 'email_delivery', type: string) => {
  const column = table === 'notification' ? 'type' : 'template_key';
  const found = await h.owner.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM ${table} WHERE ${column} = $1`,
    [type],
  );
  return found.rows[0]!.n;
};

beforeAll(async () => {
  h = await startHarness();
  await registerVerified(h, 'buyer@example.test');
  buyer = (await signIn(h, 'buyer@example.test')).client;
  buyerId = await userIdOf(h, 'buyer@example.test');
});
afterAll(async () => {
  await h.stop();
});

describe('notifications', () => {
  it('envoie le transactionnel même quand tout est coupé, et respecte le reste', async () => {
    for (const type of NOTIFICATION_TYPES) {
      for (const channel of ['in_app', 'email']) {
        await h.owner.query(
          `INSERT INTO notification_preference (user_id, type, channel, enabled)
           VALUES ($1, $2, $3, false)`,
          [buyerId, type, channel],
        );
      }
    }
    await createDb(h.appPool).transaction(async (tx) => {
      const where = { path: 'commandes/x', reference: 'FO-1' };
      await emailUser(tx, buyerId, 'order_created', 'order_created:t', where);
      await emailUser(tx, buyerId, 'order_created', 'order_created:t', where);
      await emailUser(tx, buyerId, 'shipment_updated', 'shipment_updated:t', where);
    });
    expect(await count('notification', 'order_created')).toBe(1);
    expect(await count('email_delivery', 'order_created')).toBe(1);
    expect(await count('notification', 'shipment_updated')).toBe(0);
    expect(await count('email_delivery', 'shipment_updated')).toBe(0);
    const inbox = dataOf<{ notifications: { path: string; amountMinor: number | null }[] }>(
      await buyer.get('/v1/notifications'),
    );
    expect(inbox.notifications).toMatchObject([{ path: 'commandes/x', amountMinor: null }]);
    const settings = dataOf<{ preferences: { type: string }[] }>(
      await buyer.get('/v1/notification-preferences'),
    );
    expect(new Set(settings.preferences.map((p) => p.type))).toEqual(
      new Set(['order_expired', 'shipment_updated']),
    );
  });

  it('prévient une seule fois d’une offre expirée, d’un stock bas et d’une panne', async () => {
    await staff(h, 'stock@example.test', 'logistics_operator');
    await staff(h, 'boss@example.test', 'super_admin');
    const quote = await h.owner.query<{ id: string }>(
      `INSERT INTO quote_request (number, user_id, status, snapshot, idempotency_key)
       VALUES ('DV-T', $1, 'sent', '{}', $2) RETURNING id`,
      [buyerId, randomUUID()],
    );
    const author = await userIdOf(h, 'stock@example.test');
    const sender = await userIdOf(h, 'boss@example.test');
    await h.owner.query(
      `INSERT INTO quote_revision (quote_id, revision_no, content, reason, valid_until,
         created_by, created_at)
       VALUES ($1, 1, '{}', 'offre', now() - interval '1 hour', $2, now() - interval '2 days')`,
      [quote.rows[0]!.id, author],
    );
    await h.owner.query('UPDATE quote_revision SET sent_by = $1, sent_at = created_at', [sender]);
    const product = await h.owner.query<{ id: string }>(
      `INSERT INTO product (sku, sales_modes, moq, order_multiple, origin_country, net_weight_g,
         gross_weight_g, length_mm, width_mm, height_mm)
       VALUES ('LOW', '{wholesale}', 1, 1, 'CN', 1, 1, 1, 1, 1) RETURNING id`,
    );
    await h.owner.query(
      `WITH v AS (INSERT INTO product_variant (product_id, sku) VALUES ($1, 'LOW-A') RETURNING id),
            w AS (INSERT INTO warehouse (code, name, country)
                  VALUES ('W1', 'Essai', 'CN') RETURNING id)
       INSERT INTO inventory_item (warehouse_id, variant_id, on_hand, reorder_point)
       SELECT w.id, v.id, 2, 5 FROM v, w`,
      [product.rows[0]!.id],
    );
    await h.owner.query(
      `INSERT INTO email_delivery (template_key, template_version, to_email, locale,
         idempotency_key, status)
       VALUES ('order_created', 1, 'x@example.test', 'fr-FR', 'dead-1', 'dead')`,
    );
    const db = createDb(h.appPool);
    await sweepNotifications(db);
    await sweepNotifications(db);
    for (const type of ['quote_expired', 'stock_low', 'integration_error']) {
      expect(await count('notification', type), type).toBe(1);
      expect(await count('email_delivery', type), type).toBe(1);
    }
  });

  it('a un objet, un texte et un titre pour chaque déclencheur, en trois langues', () => {
    for (const locale of SUPPORTED_LOCALES) {
      const t = createTranslator(locale);
      for (const type of NOTIFICATION_TYPES) {
        for (const key of [`notifications.type.${type}`, `mail.${type}.subject`]) {
          expect(
            t(key as never, { number: 'N', message: '', amount: '1', url: 'u' }),
            key,
          ).not.toBe(key);
        }
      }
      expect(Object.keys(TRIGGERS).length).toBeGreaterThan(NOTIFICATION_TYPES.length);
    }
  });
});
