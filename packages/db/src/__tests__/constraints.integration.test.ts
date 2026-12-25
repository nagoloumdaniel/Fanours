import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PoolClient } from 'pg';
import { startDatabase, type TestDatabase } from './support.js';

let database: TestDatabase;
let client: PoolClient;

const U1 = '00000000-0000-4000-8000-000000000001';
const U2 = '00000000-0000-4000-8000-000000000002';
const HASH = 'a'.repeat(64);

type Row = Record<string, unknown>;

function insert(table: string, row: Row) {
  const columns = Object.keys(row);
  return client.query(
    `INSERT INTO "${table}" (${columns.join(',')})
     VALUES (${columns.map((_, i) => `$${i + 1}`).join(',')})`,
    Object.values(row),
  );
}

const user = (o: Row = {}) => ({ email: 'n@x.fr', email_normalized: 'n@x.fr', ...o });
const session = (o: Row = {}) => ({
  user_id: U1,
  token_hash: HASH,
  absolute_expires_at: new Date(Date.now() + 3_600_000),
  ...o,
});
const mfa = (o: Row = {}) => ({
  user_id: U1,
  secret_ciphertext: 'c',
  secret_key_version: 'v1',
  ...o,
});
const approval = (o: Row = {}) => ({
  kind: 'refund',
  payload: '{}',
  payload_hash: HASH,
  requested_by: U1,
  amount: '10',
  currency: 'EUR',
  correlation_id: 'c',
  expires_at: new Date(Date.now() + 3_600_000),
  ...o,
});
const permission = (o: Row = {}) => ({
  code: 'support_agent:order:read',
  role_code: 'support_agent',
  resource: 'order',
  action: 'read',
  ...o,
});
const outbox = (o: Row = {}) => ({
  event_type: 'order.created',
  aggregate_type: 'order',
  aggregate_id: 'o1',
  idempotency_key: 'k1',
  ...o,
});

/** Chaque cas : [contrainte attendue, table, ligne refusée, lignes préalables valides]. */
const cases: [string, string, Row, [string, Row][]?][] = [
  ['ck_user_locale', 'user', user({ locale: 'de' })],
  ['ck_user_theme', 'user', user({ theme: 'rose' })],
  ['ck_user_status', 'user', user({ status: 'x' })],
  ['ck_user_email_normalized', 'user', user({ email_normalized: 'N@x.fr' })],
  ['ck_user_email_normalized', 'user', user({ email_normalized: ' n@x.fr' })],
  ['ck_user_email_normalized', 'user', user({ email_normalized: '' })],
  [
    'ck_user_email_length',
    'user',
    user({ email: `${'a'.repeat(250)}@x.fr`, email_normalized: `${'a'.repeat(250)}@x.fr` }),
  ],
  ['uq_user_email_normalized', 'user', user(), [['user', user()]]],
  [
    'ck_auth_identity_provider',
    'auth_identity',
    { user_id: U1, provider: 'x', provider_subject: 's' },
  ],
  [
    'uq_auth_identity_provider_subject',
    'auth_identity',
    { user_id: U2, provider: 'google', provider_subject: 's' },
    [['auth_identity', { user_id: U1, provider: 'google', provider_subject: 's' }]],
  ],
  ['ck_session_profile', 'session', session({ profile: 'x' })],
  ['ck_session_token_hash', 'session', session({ token_hash: 'jeton-brut' })],
  ['ck_session_expiry', 'session', session({ absolute_expires_at: new Date(0) })],
  ['ck_session_revocation', 'session', session({ revoked_reason: 'x' })],
  ['uq_session_token_hash', 'session', session(), [['session', session()]]],
  ['ck_mfa_method_kind', 'mfa_method', mfa({ kind: 'sms' })],
  ['ck_mfa_method_algorithm', 'mfa_method', mfa({ algorithm: 'MD5' })],
  ['ck_mfa_method_digits', 'mfa_method', mfa({ digits: 8 })],
  ['ck_mfa_method_period', 'mfa_method', mfa({ period_seconds: 60 })],
  ['ck_mfa_method_counter', 'mfa_method', mfa({ last_counter: -1 })],
  ['uq_mfa_method_user_totp', 'mfa_method', mfa(), [['mfa_method', mfa()]]],
  [
    'ck_recovery_code_used_at',
    'recovery_code',
    { user_id: U1, code_hash: 'h', used_at: new Date(0) },
  ],
  ['ck_role_code', 'role', { code: 'root', label: 'x' }],
  [
    'ck_permission_resource',
    'permission',
    permission({ code: 'support_agent:x:read', resource: 'x' }),
  ],
  [
    'ck_permission_action',
    'permission',
    permission({ code: 'support_agent:order:x', action: 'x' }),
  ],
  ['ck_permission_code', 'permission', permission({ code: 'support_agent:order:delete' })],
  [
    'user_role_role_code_fkey',
    'user_role',
    { user_id: U1, role_code: 'super_admin', granted_by: U2 },
  ],
  [
    'user_role_pkey',
    'user_role',
    { user_id: U1, role_code: 'support_agent', granted_by: U2 },
    [['user_role', { user_id: U1, role_code: 'support_agent', granted_by: U2 }]],
  ],
  ['ck_approval_kind', 'admin_action_approval', approval({ kind: 'x' })],
  ['ck_approval_amount', 'admin_action_approval', approval({ amount: '-1', currency: 'EUR' })],
  ['ck_approval_money', 'admin_action_approval', approval({ amount: '1', currency: null })],
  ['ck_approval_currency', 'admin_action_approval', approval({ amount: '1', currency: 'eur' })],
  [
    'uq_approval_pending',
    'admin_action_approval',
    approval(),
    [['admin_action_approval', approval()]],
  ],
  [
    'ck_audit_result',
    'audit_log',
    { action: 'a', object_type: 't', object_id: 'i', result: 'x', correlation_id: 'c' },
  ],
  ['ck_outbox_state', 'outbox_event', outbox({ state: 'x' })],
  ['ck_outbox_attempts', 'outbox_event', outbox({ attempts: -1 })],
  ['ck_outbox_published', 'outbox_event', outbox({ state: 'published' })],
  ['uq_outbox_idempotency_key', 'outbox_event', outbox(), [['outbox_event', outbox()]]],
  [
    'consumed_event_pkey',
    'consumed_event',
    { event_id: U1, consumer: 'c' },
    [['consumed_event', { event_id: U1, consumer: 'c' }]],
  ],
];

beforeAll(async () => {
  database = await startDatabase();
  client = await database.pool.connect();
  await insert('user', { id: U1, email: 'a@x.fr', email_normalized: 'a@x.fr' });
  await insert('user', { id: U2, email: 'b@x.fr', email_normalized: 'b@x.fr' });
  await insert('role', { code: 'support_agent', label: 'Support' });
});
afterAll(async () => {
  client.release();
  await database.stop();
});

async function rolledBack(run: () => Promise<void>): Promise<void> {
  await client.query('BEGIN');
  try {
    await run();
  } finally {
    await client.query('ROLLBACK');
  }
}

describe('contraintes', () => {
  it.each(cases)('%s refuse la ligne (%s)', async (constraint, table, row, before = []) => {
    await rolledBack(async () => {
      for (const [beforeTable, beforeRow] of before) await insert(beforeTable, beforeRow);
      await expect(insert(table, row)).rejects.toMatchObject({ constraint });
    });
  });

  it.each([
    ['no_self_approval', `approval_status = 'approved', approved_by = requested_by`],
    ['approver_required', `approval_status = 'approved'`],
  ])('%s refuse la mise a jour (%s)', async (constraint, change) => {
    await rolledBack(async () => {
      await insert('admin_action_approval', approval());
      await expect(
        client.query(`UPDATE admin_action_approval SET ${change}`),
      ).rejects.toMatchObject({ constraint });
    });
  });

  it('executed_fields exige la reference d execution', async () => {
    await rolledBack(async () => {
      await insert('admin_action_approval', approval());
      await client.query(
        `UPDATE admin_action_approval SET approval_status = 'approved', approved_by = $1`,
        [U2],
      );
      await expect(
        client.query(`UPDATE admin_action_approval SET approval_status = 'executed'`),
      ).rejects.toMatchObject({ constraint: 'executed_fields' });
    });
  });

  it('libere l e-mail d un compte supprime', async () => {
    await rolledBack(async () => {
      await insert('user', user({ status: 'deleted', deleted_at: new Date() }));
      await expect(insert('user', user())).resolves.toBeDefined();
    });
  });

  it('autorise deux demandes differentes du meme demandeur', async () => {
    await rolledBack(async () => {
      await insert('admin_action_approval', approval());
      await expect(
        insert('admin_action_approval', approval({ payload_hash: 'b'.repeat(64) })),
      ).resolves.toBeDefined();
    });
  });

  it('supprime les dependances d un compte mais garde ses approbations', async () => {
    await rolledBack(async () => {
      await insert('session', session());
      await insert('user_role', { user_id: U1, role_code: 'support_agent', granted_by: U2 });
      await client.query('DELETE FROM "user" WHERE id = $1', [U2]);
      const granted = await client.query('SELECT granted_by FROM user_role');
      expect(granted.rows).toEqual([{ granted_by: null }]);
      await client.query('DELETE FROM "user" WHERE id = $1', [U1]);
      expect((await client.query('SELECT 1 FROM session')).rows).toEqual([]);
    });
    await rolledBack(async () => {
      await insert('admin_action_approval', approval());
      await expect(client.query('DELETE FROM "user" WHERE id = $1', [U1])).rejects.toMatchObject({
        constraint: 'admin_action_approval_requested_by_fkey',
      });
    });
  });

  it('refuse de supprimer un role attribue', async () => {
    await rolledBack(async () => {
      await insert('user_role', { user_id: U1, role_code: 'support_agent', granted_by: U2 });
      await expect(client.query('DELETE FROM role')).rejects.toMatchObject({
        constraint: 'user_role_role_code_fkey',
      });
    });
  });
});
