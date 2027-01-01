import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { proxyGate } from '../common/proxy-gate.js';

const SECRET = 's'.repeat(48);

function call(headers: Record<string, string>, path = '/v1/auth/login') {
  const request = { path, headers: { ...headers } } as unknown as Request;
  const end = vi.fn();
  const status = vi.fn(() => ({ end }));
  const next = vi.fn() as unknown as NextFunction;
  proxyGate(SECRET)(request, { status } as unknown as Response, next);
  return { request, status, next };
}

describe('porte réservée au site', () => {
  it.each([
    ['sans secret', {}],
    ['avec un faux secret', { 'x-proxy-secret': 'x'.repeat(48) }],
    ['avec un secret tronqué', { 'x-proxy-secret': SECRET.slice(1) }],
  ])('refuse un appel direct %s', (_name, headers) => {
    const { status, next } = call(headers);
    expect(status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });

  it('laisse la sonde de l hébergeur répondre', () => {
    expect(call({}, '/healthz').next).toHaveBeenCalled();
  });

  it('prend l adresse annoncée par le site, pas celle de l appelant', () => {
    const { request } = call({
      'x-proxy-secret': SECRET,
      'x-client-ip': '203.0.113.7',
      'x-forwarded-for': '198.51.100.1',
    });
    expect(request.headers['x-forwarded-for']).toBe('203.0.113.7');
  });

  it.each(['', 'pas-une-adresse', '203.0.113.7, 198.51.100.1'])(
    'ignore une adresse illisible (%s)',
    (ip) => {
      const { request, next } = call({
        'x-proxy-secret': SECRET,
        'x-client-ip': ip,
        'x-forwarded-for': '198.51.100.1',
      });
      expect(request.headers['x-forwarded-for']).toBeUndefined();
      expect(next).toHaveBeenCalled();
    },
  );
});
