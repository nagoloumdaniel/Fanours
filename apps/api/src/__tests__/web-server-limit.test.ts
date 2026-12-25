import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RATE_LIMITS } from '../common/rate-limit.js';
import { Client, startHarness, WEB_SERVER_KEY, type Harness } from './support.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.stop();
});

describe('limite du serveur web', () => {
  it('donne sa propre limite au rendu serveur, sur preuve de sa clé seulement', async () => {
    const visitor = new Client(h);
    const list = async (headers: Record<string, string>) =>
      (await visitor.call('GET', '/v1/categories?locale=fr-FR', undefined, headers)).status;
    for (let call = 0; call < RATE_LIMITS.catalog.limit; call += 1) await list({});
    expect(await list({})).toBe(429);
    expect(await list({ 'x-web-key': 'x'.repeat(WEB_SERVER_KEY.length) })).toBe(429);
    expect(await list({ 'x-web-key': WEB_SERVER_KEY })).toBe(200);
  });
});
