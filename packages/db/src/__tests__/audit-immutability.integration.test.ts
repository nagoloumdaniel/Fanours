import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq, gte } from 'drizzle-orm';
import { createDb } from '../client.js';
import { auditLog } from '../schema.js';
import { startDatabase, type TestDatabase } from './support.js';

let database: TestDatabase;

const INSERT = `INSERT INTO audit_log (actor_role, action, object_type, object_id, result,
  correlation_id, metadata) VALUES ($1, $2, 'user', 'u1', 'success', 'corr-1', '{}'::jsonb)`;

const write = (action = 'auth.login', actorRole: string | null = 'support_agent') =>
  database.pool.query(INSERT, [actorRole, action]);

/** Lignes dont le hash ou le maillon ne correspond pas au contenu. */
async function brokenLinks(): Promise<number> {
  const result = await database.pool.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM (
       SELECT a.entry_hash <> audit_entry_hash(a) AS bad_hash,
              a.prev_hash IS DISTINCT FROM lag(a.entry_hash) OVER (ORDER BY a.id) AS bad_link
         FROM audit_log a) t
      WHERE bad_hash OR bad_link`,
  );
  return result.rows[0]?.n ?? -1;
}

beforeAll(async () => {
  database = await startDatabase();
});
afterAll(async () => {
  await database.stop();
});
// TRUNCATE est bloqué par trigger : seul le propriétaire peut le désactiver.
beforeEach(async () => {
  await database.pool.query(`ALTER TABLE audit_log DISABLE TRIGGER USER;
    TRUNCATE audit_log; ALTER TABLE audit_log ENABLE TRIGGER USER`);
});

describe('audit_log', () => {
  it('refuse la mise a jour, la suppression et le vidage', async () => {
    await write();
    await expect(database.pool.query(`UPDATE audit_log SET action = 'x'`)).rejects.toThrow(
      /append-only/,
    );
    await expect(database.pool.query('DELETE FROM audit_log')).rejects.toThrow(/append-only/);
    await expect(database.pool.query('TRUNCATE audit_log')).rejects.toThrow(/append-only/);
  });

  it('accepte un acteur anonyme (actor_role NULL)', async () => {
    await write('auth.login_failed', null);
    expect(await brokenLinks()).toBe(0);
  });

  it('chaine les hash et ignore un hash fourni par le client', async () => {
    await write();
    await database.pool.query(
      `INSERT INTO audit_log (id, action, object_type, object_id, result, correlation_id,
         prev_hash, entry_hash)
       VALUES (1, 'forged', 'user', 'u1', 'success', 'c', 'faux', 'faux')`,
    );
    const { rows } = await database.pool.query<{ entry_hash: string; prev_hash: string | null }>(
      'SELECT entry_hash, prev_hash FROM audit_log ORDER BY id',
    );
    expect(rows[0]?.prev_hash).toBeNull();
    expect(rows[1]?.prev_hash).toBe(rows[0]?.entry_hash);
    expect(rows[1]?.entry_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('reste verifiable apres ajout d une colonne et dans un autre fuseau', async () => {
    await write();
    await database.pool.query('ALTER TABLE audit_log ADD COLUMN extra text');
    const client = await database.pool.connect();
    try {
      await client.query("SET timezone = 'Asia/Shanghai'");
      const { rows } = await client.query<{ ok: boolean }>(
        'SELECT bool_and(a.entry_hash = audit_entry_hash(a)) AS ok FROM audit_log a',
      );
      expect(rows[0]?.ok).toBe(true);
      await client.query('RESET timezone');
    } finally {
      client.release();
      await database.pool.query('ALTER TABLE audit_log DROP COLUMN extra');
    }
  });

  it('ne fourche pas sous ecritures concurrentes', async () => {
    await Promise.all(Array.from({ length: 40 }, (_, i) => write(`a.${i}`)));
    const { rows } = await database.pool.query('SELECT 1 FROM audit_log');
    expect(rows).toHaveLength(40);
    expect(await brokenLinks()).toBe(0);
  });

  it('echoue plutot que de fourcher avec un instantane perime', async () => {
    const stale = await database.pool.connect();
    try {
      await stale.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
      await stale.query('SELECT 1 FROM audit_log');
      await write();
      await expect(stale.query(INSERT, [null, 'stale'])).rejects.toThrow(/uq_audit_log_prev_hash/);
    } finally {
      await stale.query('ROLLBACK');
      stale.release();
    }
  });

  it('accepte une insertion Drizzle multiple sans entryHash', async () => {
    const orm = createDb(database.pool);
    const base = { result: 'success', correlationId: 'corr-3', objectType: 'refund' };
    const inserted = await orm
      .insert(auditLog)
      .values([
        { ...base, action: 'role.granted', objectId: '1' },
        { ...base, action: 'price_tier.updated', objectId: '2', metadata: { amount: '12.00' } },
        { ...base, action: 'refund.executed', objectId: '3' },
      ])
      .returning({ action: auditLog.action });
    expect(inserted).toHaveLength(3);
    const rows = await orm
      .select()
      .from(auditLog)
      .where(
        and(gte(auditLog.occurredAt, new Date('2020-01-01')), eq(auditLog.correlationId, 'corr-3')),
      );
    expect(rows).toHaveLength(3);
    expect(await brokenLinks()).toBe(0);
  });
});
