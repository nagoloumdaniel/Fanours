import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, createPool, type Database } from '../client.js';
import { appendOutboxEvent, backoffMs, consumeOnce, relayOutbox } from '../outbox.js';
import { createAppLogin, startDatabase, type TestDatabase } from './support.js';

let database: TestDatabase;
let pool: Pool;
let db: Database;

beforeAll(async () => {
  database = await startDatabase();
  pool = createPool(await createAppLogin(database));
  db = createDb(pool);
});
afterAll(async () => {
  await pool.end();
  await database.stop();
});
beforeEach(async () => {
  await database.pool.query('TRUNCATE outbox_event, consumed_event');
});

const event = (key: string) => ({
  eventType: 'stock.adjusted',
  aggregateType: 'variant',
  aggregateId: 'v1',
  payload: {},
  correlationId: 'c',
  idempotencyKey: key,
});

const states = async () =>
  (
    await database.pool.query<{ state: string; attempts: number; last_error: string | null }>(
      'SELECT state, attempts, last_error FROM outbox_event',
    )
  ).rows;

describe('outbox', () => {
  it('suit le sort de la transaction métier et ignore le doublon', async () => {
    await expect(
      db.transaction(async (tx) => {
        await appendOutboxEvent(tx, event('a'));
        throw new Error('annulation');
      }),
    ).rejects.toThrow('annulation');
    expect(await states()).toHaveLength(0);
    await db.transaction(async (tx) => {
      await appendOutboxEvent(tx, event('a'));
      await appendOutboxEvent(tx, event('a'));
    });
    expect(await states()).toHaveLength(1);
  });

  it('publie chaque événement une seule fois avec deux relais', async () => {
    await db.transaction(async (tx) => {
      for (const key of ['1', '2', '3']) await appendOutboxEvent(tx, event(key));
    });
    const seen: string[] = [];
    const publish = (record: { id: string }) => {
      seen.push(record.id);
      return Promise.resolve();
    };
    await Promise.all([relayOutbox(db, publish), relayOutbox(db, publish)]);
    await relayOutbox(db, publish);
    expect(new Set(seen).size).toBe(3);
    expect(seen).toHaveLength(3);
  });

  it('reporte un échec sans enregistrer le message d’erreur, puis abandonne', async () => {
    await db.transaction((tx) => appendOutboxEvent(tx, event('x')));
    const fail = () => Promise.reject(new TypeError('client@exemple.test'));
    expect(await relayOutbox(db, fail)).toEqual({ published: 0, failed: 1 });
    expect(await states()).toEqual([{ state: 'failed', attempts: 1, last_error: 'TypeError' }]);
    // Pas encore échu.
    expect(await relayOutbox(db, fail)).toEqual({ published: 0, failed: 0 });
    await database.pool.query('UPDATE outbox_event SET attempts = 7, available_at = now()');
    await relayOutbox(db, fail);
    expect((await states())[0]).toMatchObject({ state: 'dead' });
  });

  it('consomme une fois, et rejoue après un effet en échec', async () => {
    const id = '00000000-0000-4000-8000-000000000001';
    await expect(
      consumeOnce(db, id, 'mail', () => Promise.reject(new Error('panne'))),
    ).rejects.toThrow('panne');
    let runs = 0;
    const effect = () => {
      runs += 1;
      return Promise.resolve();
    };
    expect(await consumeOnce(db, id, 'mail', effect)).toBe('processed');
    expect(await consumeOnce(db, id, 'mail', effect)).toBe('skipped');
    expect(runs).toBe(1);
  });

  it('plafonne le délai', () => {
    expect(backoffMs(1, () => 0)).toBe(2000);
    expect(backoffMs(30, () => 0)).toBe(900_000);
  });
});
