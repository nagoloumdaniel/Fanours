// Espace client : profil, changement d'e-mail, export et demande de suppression.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dataOf } from './catalog-support.js';
import {
  PASSWORD,
  lastMail,
  registerVerified,
  signIn,
  startHarness,
  userIdOf,
  type Client,
  type Harness,
} from './support.js';

let h: Harness;
let me: Client;
let other: Client;

const login = async (email: string) => {
  await registerVerified(h, email);
  return (await signIn(h, email)).client;
};

beforeAll(async () => {
  h = await startHarness();
  me = await login('me@example.test');
  other = await login('other@example.test');
  for (const [email, number, status] of [
    ['me@example.test', 'FO-MINE', 'pending_payment'],
    ['other@example.test', 'FO-THEIRS', 'paid'],
  ] as const) {
    await h.owner.query(
      `INSERT INTO orders (number, user_id, status, currency, total_amount, idempotency_key,
         incoterm, sales_mode, destination_country, snapshot)
       VALUES ($1, $2, $3, 'EUR', '10', $4, 'DAP', 'wholesale', 'FR', '{}')`,
      [number, await userIdOf(h, email), status, randomUUID()],
    );
  }
});
afterAll(async () => {
  await h.stop();
});

describe('espace client', () => {
  it('compte seulement mes propres éléments et modifie mon profil', async () => {
    const seen = dataOf<{ openOrders: number; awaitingPayment: number }>(
      await me.get('/v1/account/overview'),
    );
    expect(seen).toMatchObject({ openOrders: 1, awaitingPayment: 1 });
    const saved = await me.call('PATCH', '/v1/account/profile', {
      displayName: 'Camille',
      locale: 'en',
    });
    expect(saved.status).toBe(200);
    expect(dataOf<{ user: { locale: string } }>(await me.get('/v1/auth/session')).user.locale).toBe(
      'en',
    );
  });

  it('exporte mes données, jamais celles d’un autre, après le mot de passe', async () => {
    expect((await me.post('/v1/account/export', { password: 'faux' })).status).toBe(401);
    const found = await me.post('/v1/account/export', { password: PASSWORD });
    expect(found.status).toBe(200);
    const text = JSON.stringify(dataOf<unknown>(found));
    expect(text).toContain('FO-MINE');
    expect(text).not.toContain('FO-THEIRS');
    expect(text).not.toContain('passwordHash');
  });

  it('ouvre une seule demande de suppression', async () => {
    for (let call = 0; call < 2; call += 1) {
      expect((await me.post('/v1/account/deletion', { password: PASSWORD })).status).toBe(202);
    }
    const rows = await h.owner.query(
      `SELECT 1 FROM dispute WHERE source = 'account_deletion' AND contact_email = $1`,
      ['me@example.test'],
    );
    expect(rows.rows).toHaveLength(1);
    expect(
      dataOf<{ deletionRequested: boolean }>(await me.get('/v1/account/overview')),
    ).toMatchObject({ deletionRequested: true });
  });

  it('change l’adresse après preuve de la nouvelle, sans dire si une adresse est prise', async () => {
    const mover = await login('mover@example.test');
    const taken = await other.post('/v1/account/email', {
      password: PASSWORD,
      newEmail: 'me@example.test',
    });
    expect(taken.status).toBe(202);
    expect(h.mails.some((mail) => mail.kind === 'email_change')).toBe(false);

    const asked = await mover.post('/v1/account/email', {
      password: PASSWORD,
      newEmail: 'new@example.test',
    });
    expect(asked.status).toBe(202);
    const { token } = lastMail(h, 'email_change', 'new@example.test');
    // Le lien ne vaut que pour le compte qui l'a demandé, avec son mot de passe.
    expect(
      (await other.post('/v1/account/email/confirm', { token, password: PASSWORD })).status,
    ).toBe(400);
    expect(
      (await mover.post('/v1/account/email/confirm', { token, password: 'faux' })).status,
    ).toBe(401);
    expect(
      (await mover.post('/v1/account/email/confirm', { token, password: PASSWORD })).status,
    ).toBe(200);
    expect((await mover.get('/v1/auth/session')).status).toBe(401);
    expect(lastMail(h, 'email_changed', 'mover@example.test')).toBeTruthy();
    expect((await signIn(h, 'new@example.test')).reply.status).toBe(200);
    expect((await signIn(h, 'mover@example.test')).reply.status).toBe(401);
  });
});
