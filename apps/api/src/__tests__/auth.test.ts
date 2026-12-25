import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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

const rows = async <T extends object>(sql: string, values: unknown[] = []) =>
  (await harness.owner.query<T>(sql, values)).rows;

describe('inscription et vérification', () => {
  it('inscrit, envoie un lien et un code, sans ouvrir de session', async () => {
    const client = new Client(harness);
    const reply = await client.post('/v1/auth/signup', {
      email: ' Ada@Example.test ',
      password: PASSWORD,
      locale: 'en',
    });
    expect(reply.status).toBe(202);
    expect(reply.body.data).toEqual({ status: 'verification_sent' });
    expect(client.cookie).toBe('');

    const { mail, token, code } = lastMail(harness, 'email_verification', 'ada@example.test');
    expect(mail.subject).toBe('Confirm your email address');
    expect(token).not.toBe('');
    expect(code).toHaveLength(6);
    const stored = JSON.stringify(await rows('SELECT * FROM auth_token'));
    expect(stored).not.toContain(token);
    const [account] = await rows<{ password_hash: string }>(
      `SELECT password_hash FROM "user" WHERE email_normalized = 'ada@example.test'`,
    );
    expect(account?.password_hash).toMatch(/^\$argon2id\$v=19\$m=65536,/);
  });

  it('refuse la connexion non vérifiée comme un mauvais mot de passe', async () => {
    const unverified = await signIn(harness, 'ada@example.test');
    const wrong = await signIn(harness, 'ada@example.test', 'mauvais mot de passe');
    expect(unverified.reply.status).toBe(401);
    expect(wrong.reply.status).toBe(401);
    expect(unverified.reply.body.error.code).toBe(wrong.reply.body.error.code);
  });

  it('ne révèle pas par inscription puis connexion qu’une adresse était prise', async () => {
    await registerVerified(harness, 'prise@example.test');
    const password = 'mot de passe du curieux';
    const probe = async (email: string) => {
      const signup = await new Client(harness).post('/v1/auth/signup', { email, password });
      const login = (await signIn(harness, email, password)).reply;
      return [signup.status, signup.body.data, login.status, login.body.error.code];
    };
    expect(await probe('prise@example.test')).toEqual(await probe('libre@example.test'));
  });

  it('vérifie par le lien, une seule fois', async () => {
    const { token } = lastMail(harness, 'email_verification', 'ada@example.test');
    const first = await new Client(harness).post('/v1/auth/verify-email', {
      token,
      password: PASSWORD,
    });
    expect(first.status).toBe(200);
    const again = await new Client(harness).post('/v1/auth/verify-email', {
      token,
      password: PASSWORD,
    });
    expect(again.body.error.code).toBe('invalid_token');
    expect((await signIn(harness, 'ada@example.test')).reply.status).toBe(200);
  });

  it('vérifie par le code, limité à 5 essais', async () => {
    const email = 'code@example.test';
    await new Client(harness).post('/v1/auth/signup', { email, password: PASSWORD });
    const { code } = lastMail(harness, 'email_verification', email);
    const wrong = code === '000000' ? '111111' : '000000';
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const reply = await new Client(harness).post('/v1/auth/verify-email', {
        email,
        code: wrong,
        password: PASSWORD,
      });
      expect(reply.status).toBe(400);
    }
    const late = await new Client(harness).post('/v1/auth/verify-email', {
      email,
      code,
      password: PASSWORD,
    });
    expect(late.status).toBe(400);

    await new Client(harness).post('/v1/auth/verify-email/resend', { email });
    const fresh = lastMail(harness, 'email_verification', email).code;
    const ok = await new Client(harness).post('/v1/auth/verify-email', {
      email,
      code: fresh,
      password: PASSWORD,
    });
    expect(ok.status).toBe(200);
  });

  it('refuse un lien expiré', async () => {
    const email = 'late@example.test';
    await new Client(harness).post('/v1/auth/signup', { email, password: PASSWORD });
    await rows(
      `UPDATE auth_token SET created_at = now() - interval '2 days',
              expires_at = now() - interval '1 day'
        WHERE user_id = (SELECT id FROM "user" WHERE email_normalized = $1)`,
      [email],
    );
    const { token } = lastMail(harness, 'email_verification', email);
    const reply = await new Client(harness).post('/v1/auth/verify-email', {
      token,
      password: PASSWORD,
    });
    expect(reply.status).toBe(400);
  });

  it('répond pareil pour une adresse déjà inscrite et ne change pas son mot de passe', async () => {
    const reply = await new Client(harness).post('/v1/auth/signup', {
      email: 'ada@example.test',
      password: 'un autre mot de passe',
    });
    expect(reply.status).toBe(202);
    expect(reply.body.data).toEqual({ status: 'verification_sent' });
    expect(lastMail(harness, 'account_exists', 'ada@example.test').token).toBe('');
    expect((await signIn(harness, 'ada@example.test')).reply.status).toBe(200);
    const unknown = await new Client(harness).post('/v1/auth/verify-email/resend', {
      email: 'personne@example.test',
    });
    expect(unknown.status).toBe(202);
  });

  it('valide les entrées sans renvoyer leur valeur', async () => {
    const reply = await new Client(harness).post('/v1/auth/signup', {
      email: 'x@example.test',
      password: 'court',
      role: 'super_admin',
    });
    expect(reply.status).toBe(400);
    expect(reply.body.error.code).toBe('validation_failed');
    expect(reply.body.error.correlationId).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.stringify(reply.body)).not.toContain('court');
  });
});

describe('pré-détournement de compte', () => {
  const email = 'victime@example.test';
  const attacker = 'mot de passe de l’attaquant';
  const verify = (body: object) => new Client(harness).post('/v1/auth/verify-email', body);

  it('ne remplace jamais le mot de passe d’un compte non vérifié', async () => {
    await new Client(harness).post('/v1/auth/signup', { email, password: attacker });
    const hashOf = async () =>
      (
        await rows<{ h: string }>(
          `SELECT password_hash AS h FROM "user" WHERE email_normalized = $1`,
          [email],
        )
      )[0]!.h;
    const before = await hashOf();
    await new Client(harness).post('/v1/auth/signup', { email, password: PASSWORD });
    expect(await hashOf()).toBe(before);
  });

  it('exige le mot de passe du compte, par le lien comme par le code', async () => {
    const { token, code } = lastMail(harness, 'email_verification', email);
    expect((await verify({ token })).status).toBe(400);
    for (const body of [{ token }, { email, code }]) {
      const reply = await verify({ ...body, password: PASSWORD });
      expect(reply.body.error.code).toBe('invalid_credentials');
    }
    const state = await rows(
      `SELECT 1 FROM "user" WHERE email_normalized = $1 AND email_verified_at IS NULL`,
      [email],
    );
    expect(state).toHaveLength(1);
  });

  it('rend le compte à la victime par la réinitialisation, qui vérifie l’adresse', async () => {
    const stale = lastMail(harness, 'email_verification', email).token;
    await new Client(harness).post('/v1/auth/password/forgot', { email });
    const { token } = lastMail(harness, 'password_reset', email);
    await new Client(harness).post('/v1/auth/password/reset', { token, password: PASSWORD });
    expect((await signIn(harness, email)).reply.status).toBe(200);
    expect((await verify({ token: stale, password: attacker })).status).toBe(400);
    expect((await signIn(harness, email, attacker)).reply.status).toBe(401);
  });
});

describe('connexion et session', () => {
  it('pose un cookie opaque HttpOnly SameSite=Lax, jamais stocké en clair', async () => {
    const client = new Client(harness);
    const reply = await client.post('/v1/auth/signin', {
      email: 'ada@example.test',
      password: PASSWORD,
    });
    expect(reply.body.data.state).toBe('authenticated');
    const cookie = reply.headers.getSetCookie()[0]!;
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain('Path=/');
    expect(cookie).not.toContain('Domain');
    expect(cookie).not.toContain('SameSite=None');
    const token = client.cookie.split('=')[1]!;
    expect(JSON.stringify(await rows('SELECT * FROM session'))).not.toContain(token);
  });

  it('régression Cyna : le profil ne contient aucun secret', async () => {
    const { client } = await signIn(harness, 'ada@example.test');
    const reply = await client.get('/v1/auth/session');
    expect(reply.status).toBe(200);
    expect(Object.keys(reply.body.data.user).sort()).toEqual([
      'displayName',
      'email',
      'emailVerified',
      'id',
      'locale',
      'mfaEnabled',
    ]);
    expect(reply.body.data.user['locale']).toBe('en');
    expect(JSON.stringify(reply.body)).not.toMatch(/argon2|passwordHash|secret|tokenHash/i);
    expect(reply.headers.get('cache-control')).toBe('no-store');
  });

  it('régression Cyna : un jeton de vérification ou de reset n’ouvre aucune session', async () => {
    const email = 'jeton@example.test';
    await new Client(harness).post('/v1/auth/signup', { email, password: PASSWORD });
    const verification = lastMail(harness, 'email_verification', email).token;
    await new Client(harness).post('/v1/auth/password/forgot', { email });
    const reset = lastMail(harness, 'password_reset', email).token;
    for (const token of [verification, reset]) {
      const client = new Client(harness);
      const asCookie = await client.get('/v1/auth/session', { cookie: `fanours_sid=${token}` });
      expect(asCookie.status).toBe(401);
      const asBearer = await client.get('/v1/auth/session', { authorization: `Bearer ${token}` });
      expect(asBearer.status).toBe(401);
    }
    const crossed = await new Client(harness).post('/v1/auth/verify-email', {
      token: reset,
      password: PASSWORD,
    });
    expect(crossed.status).toBe(400);
    const crossedBack = await new Client(harness).post('/v1/auth/password/reset', {
      token: verification,
      password: PASSWORD,
    });
    expect(crossedBack.status).toBe(400);
  });

  it('régression Cyna : exige l’origine et le jeton CSRF sur les mutations', async () => {
    const { client } = await signIn(harness, 'ada@example.test');
    const csrf = client.csrf;
    for (const headers of [
      { origin: 'https://evil.test' },
      { origin: undefined },
      { 'x-csrf-token': undefined },
      { 'x-csrf-token': 'a'.repeat(csrf.length) },
    ]) {
      const reply = await client.post('/v1/auth/signout', undefined, headers);
      expect(reply.status).toBe(403);
    }
    const login = await new Client(harness).post(
      '/v1/auth/signin',
      { email: 'ada@example.test', password: PASSWORD },
      { origin: 'https://evil.test' },
    );
    expect(login.status).toBe(403);
    expect((await client.get('/v1/auth/session')).status).toBe(200);
  });

  it('déconnecte et révoque le cookie côté serveur', async () => {
    const { client } = await signIn(harness, 'ada@example.test');
    const stolen = client.cookie;
    expect((await client.post('/v1/auth/signout')).status).toBe(204);
    const replay = await new Client(harness).get('/v1/auth/session', { cookie: stolen });
    expect(replay.status).toBe(401);
  });

  it('expire une session inactive', async () => {
    const { client } = await signIn(harness, 'ada@example.test');
    await rows(
      `UPDATE session SET last_seen_at = now() - interval '31 minutes' WHERE revoked_at IS NULL`,
    );
    const reply = await client.get('/v1/auth/session');
    expect(reply.body.error.code).toBe('session_expired');
  });

  it('refuse un compte suspendu avec la réponse d’un mauvais mot de passe', async () => {
    await registerVerified(harness, 'ban@example.test');
    const { client } = await signIn(harness, 'ban@example.test');
    await rows(
      `UPDATE "user" SET status = 'suspended' WHERE email_normalized = 'ban@example.test'`,
    );
    expect((await client.get('/v1/auth/session')).status).toBe(401);
    const again = await signIn(harness, 'ban@example.test');
    expect(again.reply.body.error.code).toBe('invalid_credentials');
  });

  it('répond pareil pour un compte inconnu et limite à 5 essais par quart d’heure', async () => {
    const client = new Client(harness);
    const attempt = (email: string) =>
      client.post('/v1/auth/signin', { email, password: 'mauvais mot de passe' });
    const known = await attempt('ada@example.test');
    const unknown = await attempt('absent@example.test');
    expect(unknown.status).toBe(known.status);
    expect(unknown.body.error.code).toBe(known.body.error.code);
    for (let i = 0; i < 4; i += 1) await attempt('absent@example.test');
    const blocked = await attempt('absent@example.test');
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
  });
});

describe('gestion des sessions', () => {
  it('liste et révoque ses propres sessions seulement', async () => {
    await registerVerified(harness, 'multi@example.test');
    const first = (await signIn(harness, 'multi@example.test')).client;
    const second = (await signIn(harness, 'multi@example.test')).client;
    const list = await first.get('/v1/auth/sessions');
    expect(list.body.data.sessions).toHaveLength(2);
    const other = list.body.data.sessions.find((s) => !s.current)!;

    const intruder = (await signIn(harness, 'ada@example.test')).client;
    const idor = await intruder.call('DELETE', `/v1/auth/sessions/${other.id}`);
    expect(idor.status).toBe(404);
    expect((await second.get('/v1/auth/session')).status).toBe(200);

    expect((await first.call('DELETE', `/v1/auth/sessions/${other.id}`)).status).toBe(204);
    expect((await second.get('/v1/auth/session')).status).toBe(401);
  });
});

describe('mot de passe', () => {
  it('répond pareil au forgot, réinitialise une fois et révoque les sessions', async () => {
    const email = 'oubli@example.test';
    await registerVerified(harness, email);
    const { client: old } = await signIn(harness, email);

    const unknown = await new Client(harness).post('/v1/auth/password/forgot', {
      email: 'nul@example.test',
    });
    const known = await new Client(harness).post('/v1/auth/password/forgot', { email });
    expect([unknown.status, known.status]).toEqual([202, 202]);
    expect(unknown.body.data).toEqual(known.body.data);
    expect(harness.mails.some((m) => m.to === 'nul@example.test')).toBe(false);

    const { token } = lastMail(harness, 'password_reset', email);
    const password = 'un nouveau mot de passe';
    const reset = await new Client(harness).post('/v1/auth/password/reset', { token, password });
    expect(reset.status).toBe(200);
    expect(reset.headers.getSetCookie()).toEqual([]);
    const replay = await new Client(harness).post('/v1/auth/password/reset', { token, password });
    expect(replay.body.error.code).toBe('invalid_token');
    expect((await old.get('/v1/auth/session')).status).toBe(401);
    expect((await signIn(harness, email)).reply.status).toBe(401);
    expect((await signIn(harness, email, password)).reply.status).toBe(200);
    expect(lastMail(harness, 'password_changed', email).token).toBe('');
  });

  it('change le mot de passe avec l’ancien et ferme les autres sessions', async () => {
    const email = 'change@example.test';
    await registerVerified(harness, email);
    const current = (await signIn(harness, email)).client;
    const other = (await signIn(harness, email)).client;
    const before = current.cookie;
    const wrong = await current.post('/v1/auth/password/change', {
      currentPassword: 'faux',
      newPassword: 'un nouveau mot de passe',
    });
    expect(wrong.status).toBe(401);
    const reply = await current.post('/v1/auth/password/change', {
      currentPassword: PASSWORD,
      newPassword: 'un nouveau mot de passe',
    });
    expect(reply.status).toBe(200);
    expect(current.cookie).not.toBe(before);
    expect((await current.get('/v1/auth/session')).status).toBe(200);
    expect((await other.get('/v1/auth/session')).status).toBe(401);
  });

  it('n’écrit ni mot de passe ni jeton dans les journaux ou l’audit', async () => {
    const written = harness.logs.join('') + JSON.stringify(await rows('SELECT * FROM audit_log'));
    expect(written).not.toContain(PASSWORD);
    for (const mail of harness.mails) {
      const token = /#token=([\w-]+)/.exec(mail.text)?.[1];
      if (token !== undefined) expect(written).not.toContain(token);
    }
  });
});
