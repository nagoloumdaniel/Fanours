import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { networkOf } from '../common/http.js';
import {
  Client,
  PASSWORD,
  registerVerified,
  signIn,
  startHarness,
  type Harness,
} from './support.js';

describe('réseau du client', () => {
  it('regroupe IPv6 par /64 et laisse IPv4 entier', () => {
    expect(networkOf('2001:db8:1:2:aaaa::1')).toBe(networkOf('2001:0db8:0001:0002::ffff'));
    expect(networkOf('2001:db8:1:2::1')).not.toBe(networkOf('2001:db8:1:3::1'));
    expect(networkOf('::1')).toBe('0:0:0:0/64');
    expect(networkOf('::ffff:192.0.2.7')).toBe('192.0.2.7');
    expect(networkOf('192.0.2.7')).toBe('192.0.2.7');
  });
});

describe('limites de connexion', () => {
  let harness: Harness;
  beforeAll(async () => {
    harness = await startHarness();
  });
  afterAll(async () => {
    await harness.stop();
  });

  const attempt = (email: string, ip?: string, password = 'mauvais mot de passe') =>
    new Client(harness).post(
      '/v1/auth/signin',
      { email, password },
      ip === undefined ? {} : { 'x-forwarded-for': ip },
    );

  it('compte un /64 comme une seule source', async () => {
    for (let i = 1; i <= 5; i += 1) await attempt('six@example.test', `2001:db8:5:5::${i}`);
    const blocked = await attempt('six@example.test', '2001:db8:5:5:ffff::9');
    expect(blocked.status).toBe(429);
  });

  it('ralentit un compte attaqué depuis de nombreuses adresses', async () => {
    const statuses = [];
    for (let i = 0; i < 9; i += 1) statuses.push((await attempt('cible@example.test')).status);
    expect(statuses.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
    expect(statuses).toContain(429);
    const blocked = await attempt('cible@example.test');
    expect(Number(blocked.headers.get('retry-after'))).toBeLessThanOrEqual(60);
  });

  it('ne bloque pas le titulaire depuis une adresse déjà connue', async () => {
    const email = 'titulaire@example.test';
    await registerVerified(harness, email);
    const { client, reply } = await signIn(harness, email);
    expect(reply.status).toBe(200);
    for (let i = 0; i < 8; i += 1) await attempt(email);
    expect((await attempt(email)).status).toBe(429);
    const again = await attempt(email, client.ip, PASSWORD);
    expect(again.status).toBe(200);
  });
});
