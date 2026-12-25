// @vitest-environment node
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { PRIVATE_SEGMENTS } from '../lib/private-routes';

const source = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8');
const ORIGIN = 'https://shop.test';

const { classify, storable } = runInNewContext(`${source};({ classify, storable })`, {
  self: { location: { origin: ORIGIN }, addEventListener: () => undefined },
  URL,
}) as {
  classify: (url: string, method: string, mode: string) => string;
  storable: (response: { status: number; redirected: boolean }) => boolean;
};

const navigate = (path: string) => classify(`${ORIGIN}${path}`, 'GET', 'navigate');

describe('service worker', () => {
  it('ne garde que les pages publiques listées', () => {
    for (const path of ['/fr', '/en/catalogue', '/zh-cn/produits/tasse']) {
      expect(navigate(path), path).toBe('page');
    }
  });

  it('ne garde jamais une page privée, dans aucune langue', () => {
    for (const locale of ['fr', 'en', 'zh-cn']) {
      for (const segment of PRIVATE_SEGMENTS) {
        expect(navigate(`/${locale}/${segment}`), segment).toBe('navigation');
        expect(navigate(`/${locale}/${segment}/abc`), segment).toBe('navigation');
      }
    }
  });

  it('laisse au réseau l API, les données de page, les écritures et les autres origines', () => {
    expect(classify(`${ORIGIN}/api/v1/orders`, 'GET', 'cors')).toBe('network');
    expect(classify(`${ORIGIN}/fr/catalogue?_rsc=1`, 'GET', 'cors')).toBe('network');
    expect(classify(`${ORIGIN}/fr`, 'POST', 'navigate')).toBe('network');
    expect(classify('https://ailleurs.test/fr', 'GET', 'navigate')).toBe('network');
    expect(navigate('/fr/catalogue?q=x')).toBe('navigation');
  });

  it('refuse une erreur ou une redirection', () => {
    expect(storable({ status: 200, redirected: false })).toBe(true);
    expect(storable({ status: 500, redirected: false })).toBe(false);
    expect(storable({ status: 200, redirected: true })).toBe(false);
  });
});
