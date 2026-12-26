import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy } from '../lib/csp';
import { middleware } from '../middleware';

const visit = (path: string) => middleware(new NextRequest(`https://shop.test${path}`));
const policyOf = async (path: string) =>
  (await visit(path)).headers.get('content-security-policy') ?? '';

describe('CSP', () => {
  it('interdit tout script en ligne sans nonce et tout encadrement', () => {
    const policy = contentSecurityPolicy('abc');
    expect(policy).toContain("script-src 'self' 'nonce-abc' 'strict-dynamic';");
    expect(policy).not.toMatch(/script-src[^;]*unsafe/);
    expect(policy).toContain("frame-ancestors 'none'");
  });

  it('tire un nonce par requête', async () => {
    expect(await policyOf('/fr')).not.toBe(await policyOf('/fr'));
    expect(await policyOf('/fr')).toContain('upgrade-insecure-requests');
  });

  it('sort les pages privées de l index, pas les pages publiques', async () => {
    expect((await visit('/en/panier')).headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect((await visit('/fr/commandes/1')).headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect((await visit('/fr/catalogue')).headers.get('x-robots-tag')).toBeNull();
  });
});
