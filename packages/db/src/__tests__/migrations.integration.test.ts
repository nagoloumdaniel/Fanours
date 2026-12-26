import { readdirSync } from 'node:fs';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { migrate } from '../migrate-core.js';
import { migrationsDir, startDatabase, type TestDatabase } from './support.js';

let database: TestDatabase;
let directory: string;

const run = (dir = directory) => migrate({ directory: dir, client: database.pool });
const appliedCount = async () =>
  (await database.pool.query<{ n: number }>('SELECT count(*)::int AS n FROM schema_migrations'))
    .rows[0]?.n;

beforeAll(async () => {
  database = await startDatabase({ migrated: false });
});
afterAll(async () => {
  await database.stop();
});
beforeEach(async () => {
  await database.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
  directory = await mkdtemp(join(tmpdir(), 'fanours-migrations-'));
  await cp(migrationsDir, directory, { recursive: true });
});
afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

const TOTAL = readdirSync(new URL('../../migrations', import.meta.url)).filter((f) =>
  f.endsWith('.sql'),
).length;

describe('migrations', () => {
  it('applique tout sur une base vide, puis ignore tout au rejeu', async () => {
    const first = await run();
    expect(first.map((m) => m.status)).toEqual(Array(TOTAL).fill('applied'));
    const second = await run();
    expect(second.map((m) => m.status)).toEqual(Array(TOTAL).fill('skipped'));
    expect(await appliedCount()).toBe(TOTAL);
  });

  it('cree les tables attendues', async () => {
    await run();
    const result = await database.pool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'public' ORDER BY table_name`,
    );
    expect(result.rows.map((row) => row.table_name)).toEqual([
      'address',
      'admin_action_approval',
      'audit_log',
      'auth_identity',
      'auth_token',
      'business_account',
      'business_document',
      'business_review_event',
      'cart',
      'cart_item',
      'category',
      'category_translation',
      'compliance_alert',
      'consumed_event',
      'content_page',
      'content_page_translation',
      'country_registry',
      'coupon',
      'coupon_redemption',
      'currency',
      'customer_price_rule',
      'dispute',
      'dispute_message',
      'email_delivery',
      'email_template',
      'fx_rate',
      'home_slide',
      'home_slide_translation',
      'hs_review',
      'inventory_item',
      'inventory_movement',
      'invoice',
      'invoice_counter',
      'mfa_method',
      'notification',
      'notification_preference',
      'order_document',
      'order_line',
      'order_status_event',
      'orders',
      'outbox_event',
      'payment',
      'payment_event',
      'payment_reconciliation',
      'payment_reconciliation_line',
      'payment_reconciliation_note',
      'permission',
      'price_tier',
      'product',
      'product_compliance',
      'product_media',
      'product_translation',
      'product_variant',
      'quote_message',
      'quote_request',
      'quote_revision',
      'recovery_code',
      'redirect_rule',
      'refund',
      'return_item',
      'return_request',
      'role',
      'schema_migrations',
      'session',
      'shipment',
      'shipping_rate',
      'stock_count',
      'stock_count_line',
      'stock_reservation',
      'tracking_event',
      'trade_country',
      'trade_rule',
      'trade_rule_version',
      'user',
      'user_role',
      'warehouse',
      'webhook_event',
    ]);
  });

  it('refuse une migration modifiee apres application', async () => {
    await run();
    const file = join(directory, '0002_identity.sql');
    await writeFile(file, `${await readFile(file, 'utf8')}\n-- altere`);
    await expect(run()).rejects.toThrow(/0002.*modifiee/s);
  });

  it('ignore la difference de fins de ligne CRLF', async () => {
    await run();
    const file = join(directory, '0002_identity.sql');
    await writeFile(file, (await readFile(file, 'utf8')).replace(/\r?\n/g, '\r\n'));
    await expect(run()).resolves.toHaveLength(TOTAL);
  });

  it('refuse une migration appliquee puis supprimee', async () => {
    await run();
    await rm(join(directory, '0004_outbox.sql'));
    await expect(run()).rejects.toThrow(/0004.*absente/s);
  });

  it('refuse deux fichiers de meme numero et un nom hors convention', async () => {
    await writeFile(join(directory, '0004_bis.sql'), 'SELECT 1;');
    await expect(run()).rejects.toThrow(/0004/);
    await rm(join(directory, '0004_bis.sql'));
    await writeFile(join(directory, '5_court.sql'), 'SELECT 1;');
    await expect(run()).rejects.toThrow(/5_court\.sql/);
  });

  it('annule entierement une migration en echec, puis reprend', async () => {
    const broken = join(directory, '0099_broken.sql');
    await writeFile(broken, 'CREATE TABLE partial (id int); SELECT boom;');
    await expect(run()).rejects.toThrow(/boom/);
    expect(await appliedCount()).toBe(TOTAL);
    const table = await database.pool.query("SELECT to_regclass('public.partial') AS t");
    expect(table.rows[0]).toEqual({ t: null });
    await writeFile(broken, 'CREATE TABLE partial (id int);');
    expect((await run()).at(-1)?.status).toBe('applied');
  });

  it('serialise deux executions concurrentes', async () => {
    const results = await Promise.all([run(), run()]);
    const applied = results.flat().filter((m) => m.status === 'applied');
    expect(applied).toHaveLength(TOTAL);
    expect(await appliedCount()).toBe(TOTAL);
  });
});
