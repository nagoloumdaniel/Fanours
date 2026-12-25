import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { middleware } from '../middleware';
import { PAGE_LIMIT } from '../lib/visitor-limit';

const visit = (path: string, forwardedFor: string) =>
  middleware(
    new NextRequest(`http://shop.test${path}`, { headers: { 'x-forwarded-for': forwardedFor } }),
  );

describe('limite par visiteur', () => {
  it.each([
    ['/fr/produits/x', '203.0.113.1', 'Trop de tentatives'],
    ['/en/produits/x', '203.0.113.2', 'Too many attempts'],
    ['/zh-cn/produits/x', '203.0.113.3', '尝试次数过多'],
  ])('arrête un visiteur sur %s sans gêner les autres', async (path, ip, message) => {
    for (let call = 0; call < PAGE_LIMIT; call += 1) visit(path, ip);
    // Une adresse inventée en tête de liste ne donne pas un nouveau quota.
    const refused = visit(path, `198.51.100.9, ${ip}`);
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await refused.text()).toContain(message);
    expect(visit(path, '192.0.2.7').status).toBe(200);
  });
});
