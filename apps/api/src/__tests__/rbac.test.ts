import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { authToken, createDb } from '@fanours/db';
import { PgDialect } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveSession, type SessionContext } from '../modules/auth/sessions.js';
import { ApprovalService } from '../modules/rbac/approval.service.js';
import { scopeCondition, scopeFor } from '../modules/rbac/scope.js';
import {
  enroll,
  grant,
  registerVerified,
  signIn,
  startHarness,
  userIdOf,
  type Harness,
} from './support.js';

let harness: Harness;
let approvals: ApprovalService;
beforeAll(async () => {
  harness = await startHarness();
  approvals = harness.app.get(ApprovalService);
});
afterAll(async () => {
  await harness.stop();
});

async function staff(email: string, role: string) {
  const account = await enroll(harness, email);
  await grant(harness, email, role);
  const token = account.client.cookie.split('=')[1]!;
  const context: SessionContext = await resolveSession(createDb(harness.appPool), token);
  return { ...account, context };
}

const refund = () => ({ kind: 'refund' as const, payload: { order: randomUUID() } });
const money = { amount: '12.5000', currency: 'EUR' };
const audit = async (action: string) =>
  (await harness.owner.query<object>('SELECT * FROM audit_log WHERE action = $1', [action])).rows;

describe('accès aux routes d’administration', () => {
  it('refuse un anonyme, un client et journalise le refus', async () => {
    const anonymous = await (
      await signIn(harness, 'x@example.test')
    ).client.get('/v1/admin/session');
    expect(anonymous.status).toBe(401);
    await registerVerified(harness, 'client@example.test');
    const { client } = await signIn(harness, 'client@example.test');
    for (const path of ['/v1/admin/session', '/v1/admin/audit-log']) {
      expect((await client.get(path)).body.error.code).toBe('forbidden');
    }
    expect((await audit('rbac.denied')).length).toBeGreaterThanOrEqual(2);
  });

  it('exige le second facteur de tout rôle, obligatoire ou non', async () => {
    await registerVerified(harness, 'lecteur@example.test');
    await grant(harness, 'lecteur@example.test', 'analyst_readonly');
    const { client } = await signIn(harness, 'lecteur@example.test');
    expect((await client.get('/v1/admin/audit-log')).body.error.code).toBe('mfa_required');
  });

  it('applique la matrice lue en base', async () => {
    const analyst = await staff('analyste@example.test', 'analyst_readonly');
    const me = await analyst.client.get('/v1/admin/session');
    expect(me.status).toBe(200);
    expect(me.body.data.permissions).toEqual([
      'analytics:read',
      'audit_log:read',
      'content_page:read',
      'order:read',
      'product:read',
    ]);
    const log = await analyst.client.get('/v1/admin/audit-log');
    expect(log.status).toBe(200);
    expect(JSON.stringify(log.body)).not.toMatch(/ipHash|metadata/);

    const support = await staff('support@example.test', 'support_agent');
    expect((await support.client.get('/v1/admin/audit-log')).status).toBe(403);

    // Une permission retirée de la base n'existe plus, quoi que dise le code.
    await harness.owner.query(
      `DELETE FROM permission WHERE code = 'analyst_readonly:audit_log:read'`,
    );
    expect((await analyst.client.get('/v1/admin/audit-log')).status).toBe(403);
  });
});

describe('portée des ressources', () => {
  it('limite au propriétaire qui n’a pas la permission', () => {
    const none = { roles: [], userId: 'u1' };
    expect(scopeFor(none, 'order', 'read')).toBe('own');
    expect(scopeFor({ ...none, roles: ['support_agent'] }, 'order', 'read')).toBe('all');
    expect(scopeFor({ ...none, roles: ['support_agent'] }, 'order', 'delete')).toBe('own');
    const own = scopeCondition('own', authToken.userId, 'u1');
    expect(new PgDialect().sqlToQuery(sql`${own}`).params).toEqual(['u1']);
    expect(scopeCondition('all', authToken.userId, 'u1')).toBeUndefined();
  });
});

describe('double contrôle', () => {
  it('refuse l’auto-approbation et l’approbateur sans le rôle', async () => {
    const asker = await staff('fin1@example.test', 'finance_manager');
    const support = await staff('support2@example.test', 'support_agent');
    await expect(
      approvals.request(support.context, refund(), randomUUID(), money),
    ).rejects.toMatchObject({ code: 'forbidden' });

    const { id } = await approvals.request(asker.context, refund(), randomUUID(), money);
    await expect(approvals.approve(asker.context, id, randomUUID())).rejects.toMatchObject({
      code: 'self_approval_forbidden',
    });
    await expect(approvals.approve(support.context, id, randomUUID())).rejects.toMatchObject({
      code: 'forbidden',
    });
  });

  it('n’approuve et n’exécute qu’une fois, même en concurrence', async () => {
    const asker = await staff('fin2@example.test', 'finance_manager');
    const first = await staff('fin3@example.test', 'finance_manager');
    const second = await staff('fin4@example.test', 'finance_manager');
    const request = refund();
    const { id } = await approvals.request(asker.context, request, randomUUID(), money);

    const early = approvals.execute(
      asker.context,
      id,
      { ...request, money },
      'ref-0',
      randomUUID(),
    );
    await expect(early).rejects.toMatchObject({ code: 'conflict' });

    const votes = await Promise.allSettled([
      approvals.approve(first.context, id, randomUUID()),
      approvals.approve(second.context, id, randomUUID()),
    ]);
    expect(votes.filter((v) => v.status === 'fulfilled')).toHaveLength(1);
    expect(await audit('approval.approved')).toHaveLength(1);

    await expect(
      approvals.execute(
        asker.context,
        id,
        { ...request, money, payload: { order: 'autre' } },
        'ref-1',
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: 'conflict' });

    let effects = 0;
    const run = (ref: string) =>
      approvals.execute(asker.context, id, { ...request, money }, ref, randomUUID(), () => {
        effects += 1;
        return Promise.resolve();
      });
    const runs = await Promise.allSettled([run('ref-a'), run('ref-b')]);
    expect(runs.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(effects).toBe(1);
  });

  it('annule l’exécution si l’effet échoue, et refuse une demande expirée', async () => {
    const asker = await staff('fin5@example.test', 'finance_manager');
    const approver = await staff('fin6@example.test', 'finance_manager');
    const request = refund();
    const { id } = await approvals.request(asker.context, request, randomUUID(), money);
    await approvals.approve(approver.context, id, randomUUID());
    await expect(
      approvals.execute(asker.context, id, { ...request, money }, 'ref-x', randomUUID(), () =>
        Promise.reject(new Error('prestataire indisponible')),
      ),
    ).rejects.toThrow('prestataire');
    const state = await harness.owner.query(
      'SELECT approval_status, approved_by FROM admin_action_approval WHERE id = $1',
      [id],
    );
    expect(state.rows[0]).toEqual({
      approval_status: 'approved',
      approved_by: await userIdOf(harness, 'fin6@example.test'),
    });

    const stale = await approvals.request(asker.context, refund(), randomUUID(), money);
    await harness.owner.query('ALTER TABLE admin_action_approval DISABLE TRIGGER USER');
    await harness.owner.query(
      `UPDATE admin_action_approval SET created_at = now() - interval '2 days',
              expires_at = now() - interval '1 day' WHERE id = $1`,
      [stale.id],
    );
    await harness.owner.query('ALTER TABLE admin_action_approval ENABLE TRIGGER USER');
    await expect(approvals.approve(approver.context, stale.id, randomUUID())).rejects.toMatchObject(
      { code: 'conflict' },
    );
  });
});

describe('exécution : la demande et les personnes sont revérifiées', () => {
  async function approved(prefix: string) {
    const asker = await staff(`${prefix}-a@example.test`, 'finance_manager');
    const approver = await staff(`${prefix}-b@example.test`, 'finance_manager');
    const request = { ...refund(), money };
    const { id } = await approvals.request(asker.context, request, randomUUID(), money);
    await approvals.approve(approver.context, id, randomUUID());
    const run = (input: Parameters<ApprovalService['execute']>[2]) =>
      approvals.execute(asker.context, id, input, randomUUID(), randomUUID());
    return { asker, approver, request, run };
  }

  it('refuse un autre montant, une autre devise ou un autre type', async () => {
    const { request, run } = await approved('montant');
    for (const changed of [
      { ...request, money: { amount: '9999', currency: 'EUR' } },
      { ...request, money: { amount: '12.5', currency: 'USD' } },
      { kind: 'financial_export' as const, payload: request.payload, money },
    ]) {
      await expect(run(changed)).rejects.toMatchObject({ code: 'conflict' });
    }
    // Même montant écrit autrement : accepté.
    await expect(run({ ...request, money: { amount: '12.50', currency: 'EUR' } })).resolves.toBe(
      undefined,
    );
  });

  it.each([
    ['approbateur suspendu', 'approver', `UPDATE "user" SET status = 'suspended' WHERE id = $1`],
    ['approbateur sans rôle', 'approver', 'DELETE FROM user_role WHERE user_id = $1'],
    ['demandeur suspendu', 'asker', `UPDATE "user" SET status = 'suspended' WHERE id = $1`],
    ['demandeur sans rôle', 'asker', 'DELETE FROM user_role WHERE user_id = $1'],
  ] as const)('refuse : %s', async (_label, who, statement) => {
    const world = await approved(`${who}-${randomUUID().slice(0, 8)}`);
    await harness.owner.query(statement, [world[who].context.userId]);
    await expect(world.run(world.request)).rejects.toMatchObject({ code: 'forbidden' });
  });
});
