import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { middleware } from '../middleware';
import { FETCH_LIMIT, PAGE_LIMIT } from '../lib/visitor-limit';

const visit = (path: string, forwardedFor: string, dest = 'document') =>
  middleware(
    new NextRequest(`http://shop.test${path}`, {
      headers: { 'x-forwarded-for': forwardedFor, 'sec-fetch-dest': dest },
    }),
  );

describe('limite par visiteur', () => {
  it.each([
    ['/fr/produits/x', '203.0.113.1', 'Trop de tentatives'],
    ['/en/produits/x', '203.0.113.2', 'Too many attempts'],
    ['/zh-cn/produits/x', '203.0.113.3', '尝试次数过多'],
  ])('arrête un visiteur sur %s sans gêner les autres', async (path, ip, message) => {
    for (let call = 0; call < PAGE_LIMIT; call += 1) await visit(path, ip);
    // Une adresse inventée en tête de liste ne donne pas un nouveau quota.
    const refused = await visit(path, `198.51.100.9, ${ip}`);
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await refused.text()).toContain(message);
    expect((await visit(path, '192.0.2.7')).status).toBe(200);
  });

  // Une page affichée précharge une quinzaine de liens : ils ont leur propre quota.
  it('ne compte pas les préchargements dans le quota des pages', async () => {
    const ip = '203.0.113.20';
    for (let call = 0; call < FETCH_LIMIT; call += 1) await visit('/fr', ip, 'empty');
    expect((await visit('/fr', ip, 'empty')).status).toBe(429);
    expect((await visit('/fr', ip)).status).toBe(200);
  });
});
