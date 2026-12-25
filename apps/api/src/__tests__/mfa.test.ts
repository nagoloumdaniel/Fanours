import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { computeTotp } from '../common/totp.js';
import {
  Client,
  PASSWORD,
  lastMail,
  registerVerified,
  signIn,
  startHarness,
  type Harness,
} from './support.js';

let harness: Harness;
beforeAll(async () => {
  harness = await startHarness();
});
afterAll(async () => {
  await harness.stop();
});

const code = (secret: string) => computeTotp(secret, Math.floor(Date.now() / 30_000));
const sql = (text: string, values: unknown[] = []) => harness.owner.query(text, values);
/** Rend le code courant de nouveau utilisable, sans attendre 30 secondes. */
const forgetCounter = () => sql('UPDATE mfa_method SET last_counter = 0');

async function enroll(email: string) {
  const client = await registerVerified(harness, email);
  await client.post('/v1/auth/signin', { email, password: PASSWORD });
  const started = await client.post('/v1/mfa/enroll', { password: PASSWORD });
  const secret = started.body.data.secret;
  const confirmed = await client.post('/v1/mfa/enroll/confirm', { code: code(secret) });
  expect(confirmed.status).toBe(200);
  await forgetCounter();
  return { client, secret, recoveryCodes: confirmed.body.data.recoveryCodes };
}

async function userIdOf(email: string): Promise<string> {
  const found = await sql('SELECT id FROM "user" WHERE email_normalized = $1', [email]);
  return (found.rows[0] as { id: string }).id;
}

const grant = async (email: string, role: string) => {
  await sql('INSERT INTO user_role (user_id, role_code, is_bootstrap) VALUES ($1, $2, true)', [
    await userIdOf(email),
    role,
  ]);
};

describe('enrôlement', () => {
  it('exige le mot de passe et ne stocke ni secret ni code en clair', async () => {
    const email = 'enroll@example.test';
    await registerVerified(harness, email);
    const { client } = await signIn(harness, email);
    const refused = await client.post('/v1/mfa/enroll', { password: 'faux' });
    expect(refused.status).toBe(401);

    const started = await client.post('/v1/mfa/enroll', { password: PASSWORD });
    const secret = started.body.data.secret;
    expect(started.body.data.otpauthUrl).toContain(`secret=${secret}`);
    const wrong = await client.post('/v1/mfa/enroll/confirm', { code: 'abcdef' });
    expect(wrong.status).toBe(400);

    const before = client.cookie;
    const confirmed = await client.post('/v1/mfa/enroll/confirm', { code: code(secret) });
    expect(confirmed.body.data.recoveryCodes).toHaveLength(10);
    expect(client.cookie).not.toBe(before);

    const stored = JSON.stringify([
      (await sql('SELECT * FROM mfa_method')).rows,
      (await sql('SELECT * FROM recovery_code')).rows,
      (await sql('SELECT * FROM audit_log')).rows,
    ]);
    expect(stored).not.toContain(secret);
    expect(stored).not.toContain(confirmed.body.data.recoveryCodes[0]);
  });

  it('régression Cyna : le secret ne ressort plus jamais', async () => {
    const { client, secret } = await enroll('secret@example.test');
    const profile = await client.get('/v1/auth/session');
    expect(profile.body.data.user['mfaEnabled']).toBe(true);
    expect(JSON.stringify(profile.body)).not.toContain(secret);
    const again = await client.post('/v1/mfa/enroll', { password: PASSWORD });
    expect(again.status).toBe(409);
  });
});

describe('second facteur à la connexion', () => {
  it('n’ouvre rien avant le code, puis fait tourner la session', async () => {
    const { secret } = await enroll('login@example.test');
    const { client, reply } = await signIn(harness, 'login@example.test');
    expect(reply.body.data.state).toBe('mfa_required');
    for (const path of ['/v1/auth/sessions', '/v1/admin/session']) {
      expect((await client.get(path)).status).toBeGreaterThanOrEqual(403);
    }
    expect((await client.post('/v1/mfa/enroll', { password: PASSWORD })).status).toBe(403);
    const pending = client.cookie;

    const passed = await client.post('/v1/mfa/challenge', { code: code(secret) });
    expect(passed.body.data.state).toBe('authenticated');
    expect(client.cookie).not.toBe(pending);
    expect((await client.get('/v1/auth/sessions')).status).toBe(200);
    const old = await new Client(harness).get('/v1/auth/session', { cookie: pending });
    expect(old.status).toBe(401);
  });

  it('refuse le rejeu d’un code déjà utilisé', async () => {
    const { secret } = await enroll('replay@example.test');
    const used = code(secret);
    const first = (await signIn(harness, 'replay@example.test')).client;
    expect((await first.post('/v1/mfa/challenge', { code: used })).status).toBe(200);
    const second = (await signIn(harness, 'replay@example.test')).client;
    const replay = await second.post('/v1/mfa/challenge', { code: used });
    expect(replay.status).toBe(400);
    expect(replay.body.error.code).toBe('invalid_token');
  });

  it('limite à 5 essais et journalise les échecs', async () => {
    await enroll('brute@example.test');
    const { client } = await signIn(harness, 'brute@example.test');
    const statuses = [];
    for (let i = 0; i < 6; i += 1) {
      statuses.push((await client.post('/v1/mfa/challenge', { code: 'abcdef' })).status);
    }
    expect(statuses.at(-1)).toBe(429);
    const failures = await sql(`SELECT 1 FROM audit_log WHERE action = 'mfa.challenge_failed'`);
    expect(failures.rowCount).toBeGreaterThan(0);
  });

  it('expire la session en attente après 10 minutes', async () => {
    await enroll('pending@example.test');
    const { client } = await signIn(harness, 'pending@example.test');
    await sql(
      `UPDATE session SET created_at = now() - interval '11 minutes',
              absolute_expires_at = now() - interval '1 minute'
        WHERE mfa_verified_at IS NULL AND user_id = $1`,
      [await userIdOf('pending@example.test')],
    );
    expect((await client.get('/v1/auth/session')).body.error.code).toBe('session_expired');
  });

  it('consomme un code de récupération une seule fois et ferme les autres sessions', async () => {
    const { client: enrolled, recoveryCodes } = await enroll('recover@example.test');
    const recovery = recoveryCodes[0]!;
    const { client } = await signIn(harness, 'recover@example.test');
    const passed = await client.post('/v1/mfa/recover', { code: recovery.toLowerCase() });
    expect(passed.body.data.state).toBe('authenticated');
    expect((await enrolled.get('/v1/auth/session')).status).toBe(401);
    const again = (await signIn(harness, 'recover@example.test')).client;
    expect((await again.post('/v1/mfa/recover', { code: recovery })).status).toBe(400);
  });

  it('reste exigé après une réinitialisation du mot de passe', async () => {
    const email = 'reset@example.test';
    await enroll(email);
    await new Client(harness).post('/v1/auth/password/forgot', { email });
    const { token } = lastMail(harness, 'password_reset', email);
    const password = 'un nouveau mot de passe';
    await new Client(harness).post('/v1/auth/password/reset', { token, password });
    expect((await signIn(harness, email, password)).reply.body.data.state).toBe('mfa_required');
  });
});

describe('désactivation et élévation', () => {
  it('élève la session avec un code frais', async () => {
    const { client, secret } = await enroll('elevate@example.test');
    const before = client.cookie;
    const elevated = await client.post('/v1/mfa/elevate', { code: code(secret) });
    expect(elevated.status).toBe(200);
    expect(client.cookie).not.toBe(before);
    const rows = await sql('SELECT 1 FROM session WHERE elevated_at IS NOT NULL');
    expect(rows.rowCount).toBe(1);
  });

  it('désactive avec mot de passe et code', async () => {
    const { client, secret } = await enroll('disable@example.test');
    const wrong = await client.post('/v1/mfa/disable', { password: 'faux', code: code(secret) });
    expect(wrong.status).toBe(401);
    const done = await client.post('/v1/mfa/disable', { password: PASSWORD, code: code(secret) });
    expect(done.status).toBe(200);
    const { reply } = await signIn(harness, 'disable@example.test');
    expect(reply.body.data.state).toBe('authenticated');
  });

  it('impose l’enrôlement aux rôles finance, et interdit la désactivation', async () => {
    const email = 'finance@example.test';
    await registerVerified(harness, email);
    await grant(email, 'finance_manager');
    const { client, reply } = await signIn(harness, email);
    expect(reply.body.data.state).toBe('mfa_enrollment_required');
    expect((await client.get('/v1/auth/sessions')).body.error.code).toBe('mfa_required');

    const secret = (await client.post('/v1/mfa/enroll', { password: PASSWORD })).body.data.secret;
    const confirmed = await client.post('/v1/mfa/enroll/confirm', { code: code(secret) });
    expect(confirmed.body.data.state).toBe('authenticated');
    await forgetCounter();
    const refused = await client.post('/v1/mfa/disable', {
      password: PASSWORD,
      code: code(secret),
    });
    expect(refused.status).toBe(403);
  });
});
