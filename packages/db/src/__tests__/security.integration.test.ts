// Chaque test reproduit une attaque trouvée par l'audit sécurité.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Pool, PoolClient } from 'pg';
import { createPool } from '../client.js';
import { seed } from '../seed.js';
import { createAppLogin, startDatabase, type TestDatabase } from './support.js';

let database: TestDatabase;

const AUDIT = `INSERT INTO public.audit_log (action, object_type, object_id, result, correlation_id)
  VALUES ($1, 't', 'i', 'success', 'c')`;

async function newUser(extra: Record<string, unknown> = {}): Promise<string> {
  const id = randomUUID();
  const row = { id, email: `${id}@x.fr`, email_normalized: `${id}@x.fr`, ...extra };
  await insert(database.pool, 'user', row);
  return id;
}

function insert(on: Pool | PoolClient, table: string, row: Record<string, unknown>) {
  const columns = Object.keys(row);
  return on.query<{ id: string }>(
    `INSERT INTO public."${table}" (${columns.join(',')})
     VALUES (${columns.map((_, i) => `$${i + 1}`).join(',')}) RETURNING *`,
    Object.values(row),
  );
}

const approval = (requestedBy: string, extra: Record<string, unknown> = {}) => ({
  kind: 'refund',
  payload: '{}',
  payload_hash: randomUUID().replaceAll('-', '').repeat(2),
  amount: '10',
  currency: 'EUR',
  requested_by: requestedBy,
  correlation_id: 'c',
  expires_at: new Date(Date.now() + 3_600_000),
  ...extra,
});

const set = (id: string, assignments: string, values: unknown[] = []) =>
  database.pool.query(`UPDATE admin_action_approval SET ${assignments} WHERE id = $1`, [
    id,
    ...values,
  ]);

beforeAll(async () => {
  database = await startDatabase();
  await seed(database.url);
});
afterAll(async () => {
  await database.stop();
});

describe('1. search_path empoisonné', () => {
  it('une table temporaire audit_log ne détourne pas la chaîne', async () => {
    await database.pool.query(AUDIT, ['avant']);
    const client = await database.pool.connect();
    try {
      // Séquence propre et haute : l'attaque réussit sans erreur sur le code vulnérable.
      await client.query('CREATE TEMP TABLE audit_log (id bigserial, entry_hash text)');
      await client.query(`SELECT setval('pg_temp.audit_log_id_seq', 1000)`);
      await client.query(`INSERT INTO pg_temp.audit_log (entry_hash) VALUES ('poison')`);
      await client.query(AUDIT, ['apres']);
    } finally {
      client.release(true);
    }
    const { rows } = await database.pool.query<{ action: string; linked: boolean }>(
      `SELECT action, prev_hash IS NOT DISTINCT FROM lag(entry_hash) OVER (ORDER BY id) AS linked
         FROM public.audit_log ORDER BY id`,
    );
    expect(rows.filter((row) => !row.linked)).toEqual([]);
  });

  it('toutes les fonctions du schéma fixent leur search_path, pg_temp en dernier', async () => {
    const { rows } = await database.pool.query<{ proname: string }>(
      `SELECT proname FROM pg_proc p
        WHERE pronamespace = 'public'::regnamespace
          AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
          AND NOT coalesce('search_path=pg_catalog, public, pg_temp' = ANY (proconfig), false)`,
    );
    expect(rows).toEqual([]);
  });
});

describe('2. rôle applicatif non propriétaire', () => {
  let app: Pool;
  beforeAll(async () => {
    app = createPool(await createAppLogin(database));
  });
  afterAll(async () => {
    await app.end();
  });

  it('écrit et lit le journal', async () => {
    await app.query(AUDIT, ['app']);
    expect((await app.query('SELECT 1 FROM audit_log')).rowCount).toBeGreaterThan(0);
  });

  it.each([
    'ALTER TABLE audit_log DISABLE TRIGGER USER',
    `UPDATE audit_log SET action = 'x'`,
    'DELETE FROM audit_log',
    'TRUNCATE audit_log',
    'DROP TABLE audit_log',
    `SELECT setval('audit_log_id_seq', 1)`,
    'CREATE TABLE public.piege (id int)',
    'CREATE OR REPLACE FUNCTION public.audit_chain() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$',
    'SET session_replication_role = replica',
    `INSERT INTO role (code, label) VALUES ('super_admin', 'x')`,
    `INSERT INTO permission (code, role_code, resource, action)
       VALUES ('support_agent:refund:refund', 'support_agent', 'refund', 'refund')`,
    'DELETE FROM permission',
    'DELETE FROM "user"',
    'DELETE FROM admin_action_approval',
    'SELECT * FROM schema_migrations',
  ])('refuse : %s', async (statement) => {
    await expect(app.query(statement)).rejects.toMatchObject({ code: '42501' });
  });

  it('ne s auto-attribue pas un rôle en se disant bootstrap ou sans auteur', async () => {
    const me = await newUser();
    const grant = { user_id: me, role_code: 'super_admin' };
    await expect(insert(app, 'user_role', grant)).rejects.toThrow(/granted_by/);
    await expect(insert(app, 'user_role', { ...grant, is_bootstrap: true })).rejects.toThrow(
      /bootstrap/,
    );
  });
});

describe('4. double contrôle', () => {
  let requester: string;
  let approver: string;
  let other: string;
  beforeAll(async () => {
    [requester, approver, other] = [await newUser(), await newUser(), await newUser()];
  });

  const create = async (extra: Record<string, unknown> = {}) =>
    (await insert(database.pool, 'admin_action_approval', approval(requester, extra))).rows[0]!.id;
  const approve = (id: string) =>
    set(id, `approval_status = 'approved', approved_by = $2`, [approver]);
  const execute = (id: string, ref: string = randomUUID()) =>
    set(id, `approval_status = 'executed', execution_ref = $2`, [ref]);

  it.each(['approved', 'executed', 'rejected'])(
    'refuse une insertion directe en %s',
    async (status) => {
      await expect(
        create({
          approval_status: status,
          approved_by: approver,
          executed_at: new Date(),
          execution_ref: randomUUID(),
        }),
      ).rejects.toThrow(/pending/);
    },
  );

  it('accepte pending, approved, executed et date l exécution', async () => {
    const id = await create();
    await approve(id);
    await execute(id);
    const { rows } = await database.pool.query(
      'SELECT executed_at IS NOT NULL AS dated FROM admin_action_approval WHERE id = $1',
      [id],
    );
    expect(rows).toEqual([{ dated: true }]);
  });

  it('refuse pending vers executed', async () => {
    const id = await create();
    await expect(
      set(id, `approval_status = 'executed', approved_by = $2, execution_ref = 'r'`, [approver]),
    ).rejects.toThrow(/transition/);
  });

  it.each(['rejected', 'cancelled', 'expired'])('ne ressuscite pas une demande %s', async (end) => {
    const id = await create();
    await set(id, `approval_status = '${end}'`);
    await expect(set(id, `approval_status = 'pending'`)).rejects.toThrow(/transition/);
    await expect(approve(id)).rejects.toThrow(/transition/);
  });

  it.each([
    `payload = '{"amount": 999}'`,
    `payload_hash = repeat('f', 64)`,
    'amount = 999999',
    `currency = 'USD'`,
    'requested_by = approved_by',
    `expires_at = now() + interval '10 years'`,
    `kind = 'role_change'`,
  ])('refuse de modifier %s après approbation', async (change) => {
    const id = await create();
    await approve(id);
    await expect(set(id, change)).rejects.toThrow(/immuable/);
  });

  it('n écrit approved_by qu une fois, à l approbation', async () => {
    const id = await create();
    await expect(set(id, 'approved_by = $2', [approver])).rejects.toThrow(/approved_by/);
    await approve(id);
    await expect(set(id, 'approved_by = $2', [other])).rejects.toThrow(/approved_by/);
  });

  it('refuse approbation et exécution après expiration', async () => {
    const soon = () => new Date(Date.now() + 1_000);
    const pending = await create({ expires_at: soon() });
    const approved = await create({ expires_at: soon() });
    await approve(approved);
    await database.pool.query('SELECT pg_sleep(1.2)');
    await expect(approve(pending)).rejects.toThrow(/expir/);
    await expect(execute(approved)).rejects.toThrow(/expir/);
    await expect(set(pending, `approval_status = 'expired'`)).resolves.toBeDefined();
  });

  it('refuse la suppression et le vidage', async () => {
    const id = await create();
    await expect(
      database.pool.query('DELETE FROM admin_action_approval WHERE id = $1', [id]),
    ).rejects.toThrow(/interdit/);
    await expect(database.pool.query('TRUNCATE admin_action_approval CASCADE')).rejects.toThrow(
      /interdit/,
    );
  });

  it('refuse deux exécutions avec la même référence', async () => {
    const [first, second] = [await create(), await create()];
    await approve(first);
    await approve(second);
    await execute(first, 're_1');
    await expect(execute(second, 're_1')).rejects.toMatchObject({
      constraint: 'uq_approval_execution_ref',
    });
  });

  it.each([
    ['ck_approval_expiry', { expires_at: new Date(0) }],
    ['ck_approval_payload_hash', { payload_hash: 'x' }],
    // 5. Un remboursement sans montant positif ne passe aucun seuil.
    ['ck_approval_refund_amount', { amount: null, currency: null }],
    ['ck_approval_refund_amount', { amount: '0' }],
  ])('%s', async (constraint, extra) => {
    await expect(create(extra)).rejects.toMatchObject({ constraint });
  });
});

describe('6. auto-attribution de rôle', () => {
  it('refuse granted_by = user_id et exige un bootstrap explicite', async () => {
    const me = await newUser();
    const grant = { user_id: me, role_code: 'super_admin' };
    await expect(insert(database.pool, 'user_role', { ...grant, granted_by: me })).rejects.toThrow(
      /ck_user_role_no_self_grant/,
    );
    await expect(insert(database.pool, 'user_role', grant)).rejects.toThrow(/granted_by/);
    await expect(
      insert(database.pool, 'user_role', { ...grant, is_bootstrap: true }),
    ).resolves.toBeDefined();
  });
});

describe('7, 8, 9. permissions', () => {
  const codes = async (where: string) =>
    (
      await database.pool.query<{ code: string }>(`SELECT code FROM permission WHERE ${where}`)
    ).rows.map((row) => row.code);

  it('le seed retire une permission absente du code', async () => {
    await insert(database.pool, 'permission', {
      code: 'support_agent:refund:refund',
      role_code: 'support_agent',
      resource: 'refund',
      action: 'refund',
    });
    await seed(database.url);
    expect(await codes(`code = 'support_agent:refund:refund'`)).toEqual([]);
  });

  it('refuse un code dont le rôle n existe pas ou diffère de role_code', async () => {
    const row = { resource: 'order', action: 'read' };
    await expect(
      insert(database.pool, 'permission', { ...row, code: 'root:order:read', role_code: 'root' }),
    ).rejects.toMatchObject({ constraint: 'permission_role_code_fkey' });
    await expect(
      insert(database.pool, 'permission', {
        ...row,
        code: 'root:order:read',
        role_code: 'support_agent',
      }),
    ).rejects.toMatchObject({ constraint: 'ck_permission_code' });
  });

  it('limite les pièces B2B et le remboursement', async () => {
    expect(
      await codes(
        `resource = 'business_document'
           AND role_code IN ('catalog_manager', 'order_manager', 'support_agent')`,
      ),
    ).toEqual([]);
    expect(await codes(`role_code = 'support_agent' AND resource = 'refund'`)).toEqual([
      'support_agent:refund:read',
    ]);
  });
});

describe('10. date du journal', () => {
  it('ignore la date fournie par le client', async () => {
    const { rows } = await database.pool.query<{ recent: boolean }>(
      `INSERT INTO audit_log (occurred_at, action, object_type, object_id, result, correlation_id)
       VALUES ('1999-01-01', 'antidate', 't', 'i', 'success', 'c')
       RETURNING occurred_at > now() - interval '1 minute' AS recent`,
    );
    expect(rows).toEqual([{ recent: true }]);
  });
});

describe('11. comptes', () => {
  it.each([
    ['ck_user_email_normalized', { email: 'Victime@X.fr', email_normalized: 'autre@x.fr' }],
    ['ck_user_deleted', { status: 'deleted' }],
    ['ck_user_deleted', { deleted_at: new Date() }],
  ])('%s', async (constraint, extra) => {
    await expect(newUser(extra)).rejects.toMatchObject({ constraint });
  });

  it('refuse deux fois le même code de secours', async () => {
    const row = { user_id: await newUser(), code_hash: 'h' };
    await insert(database.pool, 'recovery_code', row);
    await expect(insert(database.pool, 'recovery_code', row)).rejects.toMatchObject({
      constraint: 'uq_recovery_code_user_hash',
    });
  });
});
