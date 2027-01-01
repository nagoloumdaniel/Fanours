import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { middleware } from '../middleware';

const SECRET = 's'.repeat(48);
const relay = (path: string, headers: Record<string, string> = {}) =>
  middleware(new NextRequest(`http://shop.test${path}`, { headers }));
/** Next annonce à la plateforme les en-têtes à transmettre sous ce préfixe. */
const sent = (response: Response, name: string) =>
  response.headers.get(`x-middleware-request-${name}`);

afterEach(() => vi.unstubAllEnvs());

describe('relais vers l API', () => {
  it('garde l hôte de l API, quel que soit le chemin', async () => {
    vi.stubEnv('API_URL', 'https://api.internal.test');
    for (const path of ['/api//evil.example/x', '/api/v1/media/a.webp?w=2']) {
      const target = new URL((await relay(path)).headers.get('x-middleware-rewrite')!);
      expect(target.host).toBe('api.internal.test');
    }
  });

  it('pose son secret et l adresse du visiteur, jamais ceux de l appelant', async () => {
    vi.stubEnv('API_PROXY_SECRET', SECRET);
    const response = await relay('/api/v1/auth/session', {
      'x-forwarded-for': '203.0.113.7',
      'x-proxy-secret': 'faux',
      'x-client-ip': '198.51.100.1',
      'x-web-key': 'faux',
    });
    expect(sent(response, 'x-proxy-secret')).toBe(SECRET);
    expect(sent(response, 'x-client-ip')).toBe('203.0.113.7');
    expect(sent(response, 'x-web-key')).toBeNull();
  });

  it.each(['/api/readyz', '/api/v1/metrics', '/api/READYZ', '/api/V1/Metrics/'])(
    'cache %s',
    async (path) => {
      expect((await relay(path)).status).toBe(404);
    },
  );
});

describe('avant le lancement', () => {
  it('n indexe aucune page tant que SITE_NOINDEX vaut true', async () => {
    vi.stubEnv('SITE_NOINDEX', 'true');
    expect((await relay('/fr/catalogue')).headers.get('x-robots-tag')).toContain('noindex');
  });
});
