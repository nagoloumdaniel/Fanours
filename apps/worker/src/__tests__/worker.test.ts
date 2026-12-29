import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  appendOutboxEvent,
  createDb,
  createPool,
  deliverEmails,
  migrate,
  type Database,
} from '@fanours/db';
import { createLogger } from '@fanours/observability';
import type { Stripe } from '@fanours/payment';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { Redis } from 'ioredis';
import type { Pool } from 'pg';
import { GenericContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createJobs, EVENT_STREAM, startJobs } from '../worker.js';

let owner: Pool;
let appPool: Pool;
let db: Database;
let redis: Redis;
let stopAll: () => Promise<void>;

beforeAll(async () => {
  const [postgres, cache] = await Promise.all([
    new PostgreSqlContainer('postgres:16-alpine').withName(`fanours-test-${randomUUID()}`).start(),
    new GenericContainer('redis:7-alpine')
      .withName(`fanours-test-${randomUUID()}`)
      .withExposedPorts(6379)
      .start(),
  ]);
  owner = createPool(postgres.getConnectionUri());
  await migrate({
    directory: fileURLToPath(new URL('../../../../packages/db/migrations', import.meta.url)),
    client: owner,
  });
  // Le worker tourne avec le rôle restreint, comme en production.
  const password = randomUUID();
  await owner.query(`CREATE ROLE app_test LOGIN PASSWORD '${password}' IN ROLE fanours_app`);
  const url = new URL(postgres.getConnectionUri());
  url.username = 'app_test';
  url.password = password;
  appPool = createPool(url.href);
  db = createDb(appPool);
  redis = new Redis(`redis://${cache.getHost()}:${cache.getMappedPort(6379)}`);
  stopAll = async () => {
    redis.disconnect();
    await appPool.end();
    await owner.end();
    await Promise.all([postgres.stop(), cache.stop()]);
  };
});
afterAll(async () => {
  await stopAll();
});

const one = async (sql: string, values: unknown[] = []) =>
  (await owner.query<{ id: string }>(sql, values)).rows[0]!.id;

async function expiredReservation(): Promise<void> {
  const product = await one(`INSERT INTO product (sku, sales_modes, moq, order_multiple,
    origin_country, net_weight_g, gross_weight_g, length_mm, width_mm, height_mm)
    VALUES ('W-1', '{wholesale}', 1, 1, 'CN', 1, 1, 1, 1, 1) RETURNING id`);
  const variant = await one(
    `INSERT INTO product_variant (product_id, sku) VALUES ($1, 'W-1-A') RETURNING id`,
    [product],
  );
  const warehouse = await one(
    `INSERT INTO warehouse (code, name, country) VALUES ('W', 'Essai', 'CN') RETURNING id`,
  );
  await owner.query(
    `INSERT INTO inventory_item (warehouse_id, variant_id, on_hand, reserved)
     VALUES ($1, $2, 10, 4)`,
    [warehouse, variant],
  );
  const cart = await one(`INSERT INTO cart (currency) VALUES ('EUR') RETURNING id`);
  await owner.query(
    `INSERT INTO stock_reservation
       (cart_id, variant_id, warehouse_id, qty, idempotency_key, created_at, expires_at)
     VALUES ($1, $2, $3, 4, 'w-1', now() - interval '1 hour', now() - interval '1 minute')`,
    [cart, variant, warehouse],
  );
}

describe('worker', () => {
  it('libère le stock échu, publie l’outbox et alerte sur une règle terminée', async () => {
    await expiredReservation();
    await db.transaction((tx) =>
      appendOutboxEvent(tx, {
        eventType: 'stock.adjusted',
        aggregateType: 'variant',
        aggregateId: 'x',
        payload: { delta: 1 },
        correlationId: 'test',
        idempotencyKey: 'w-event',
      }),
    );
    const rule = await one(`INSERT INTO trade_rule (key, country_code, rule_type, scope)
      VALUES ('w-vat', 'FR', 'vat', 'global') RETURNING id`);
    await owner.query(
      `INSERT INTO trade_rule_version (trade_rule_id, version_no, valid_from, valid_to,
         calculation_mode, source_url, source_authority, source_title, source_consulted_at)
       VALUES ($1, 1, '2000-01-01', '2001-01-01', 'none', 'https://example.invalid/x', 'Essai',
         'Essai', '2000-01-01')`,
      [rule],
    );

    const stop = startJobs(
      createJobs(db, redis, () => Promise.resolve(), 'http://localhost'),
      createLogger('worker', 'test', 'k'.repeat(32)),
    );
    await expect
      .poll(async () => (await redis.xrange(EVENT_STREAM, '-', '+')).length, { timeout: 20_000 })
      // L'ajustement, la libération et l'alerte.
      .toBeGreaterThanOrEqual(3);
    await stop();

    const stock = await owner.query('SELECT reserved FROM inventory_item');
    expect(stock.rows).toEqual([{ reserved: 0 }]);
    const alerts = await owner.query('SELECT kind, status FROM compliance_alert');
    expect(alerts.rows).toEqual([{ kind: 'expired_rule', status: 'open' }]);
    const pending = await owner.query(`SELECT 1 FROM outbox_event WHERE state <> 'published'`);
    expect(pending.rowCount).toBe(0);
    const types = (await redis.xrange(EVENT_STREAM, '-', '+')).map(([, fields]) => fields[3]);
    expect(types).toEqual(
      expect.arrayContaining(['stock.adjusted', 'stock.released', 'compliance.alert_raised']),
    );
  });
});

describe('commandes échues', () => {
  it('ferme la page Stripe de la commande expirée', async () => {
    const userId = await one(`INSERT INTO "user" (email, email_normalized)
      VALUES ('e@example.test', 'e@example.test') RETURNING id`);
    const orderId = await one(
      `INSERT INTO orders (number, user_id, status, currency, total_amount, idempotency_key,
         incoterm, sales_mode, destination_country, snapshot, placed_at)
       VALUES ('FO-W-1', $1, 'pending_payment', 'EUR', 1, 'w-order', 'DAP', 'wholesale', 'FR',
         $2, now() - interval '2 hours') RETURNING id`,
      [
        userId,
        JSON.stringify({
          cartId: randomUUID(),
          totalMinor: 100,
          locale: 'fr-FR',
          contactEmail: 'e@example.test',
        }),
      ],
    );
    await owner.query(
      `INSERT INTO payment (order_id, provider, provider_payment_id, method, currency, amount,
         idempotency_key)
       VALUES ($1, 'stripe', 'cs_test_worker', 'card', 'EUR', 1, 'w-payment')`,
      [orderId],
    );
    const closeSession = vi.fn(() => Promise.resolve('closed' as const));
    const jobs = createJobs(db, redis, () => Promise.resolve(), 'http://localhost', {
      closeSession,
    } as unknown as Stripe);
    expect(await jobs.find((job) => job.name === 'orders')!.run('test')).toBe(1);
    expect(closeSession).toHaveBeenCalledExactlyOnceWith('cs_test_worker');
  });
});

describe('file d’e-mails', () => {
  const queue = async (...keys: string[]) => {
    await owner.query('DELETE FROM email_delivery');
    for (const [index, key] of keys.entries()) {
      await owner.query(
        `INSERT INTO email_delivery
           (template_key, to_email, template_version, locale, idempotency_key, next_attempt_at)
         VALUES ('payment_succeeded', 'a@example.test', 1, 'en', $1, now() - $2 * interval '1s')`,
        [key, keys.length - index],
      );
    }
  };
  const rows = async () =>
    (
      await owner.query<{ status: string; attempts: number }>(
        'SELECT status, attempts FROM email_delivery ORDER BY idempotency_key',
      )
    ).rows;

  it('valide chaque message avant le suivant', async () => {
    await queue('a', 'b');
    const seen: string[][] = [];
    const sent = await deliverEmails(db, async () => {
      seen.push((await rows()).map((row) => row.status));
    });
    expect(sent).toBe(2);
    expect(seen).toEqual([
      ['pending', 'pending'],
      ['sent', 'pending'],
    ]);
  });

  it('un débit dépassé ne coûte aucun essai et arrête le tour', async () => {
    await queue('a', 'b');
    const throttled = new Error('trop vite');
    throttled.name = 'EmailSendFailed_429';
    let calls = 0;
    await deliverEmails(db, () => {
      calls += 1;
      return Promise.reject(throttled);
    });
    expect(calls).toBe(1);
    expect(await rows()).toEqual([
      { status: 'failed', attempts: 0 },
      { status: 'pending', attempts: 0 },
    ]);
  });
});
