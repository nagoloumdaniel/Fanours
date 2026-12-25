import { newSpanId, newTraceId } from '@fanours/observability';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './support.js';

let harness: Harness;
beforeAll(async () => {
  harness = await startHarness();
});
afterAll(() => harness.stop());

describe('sondes et métriques', () => {
  it('répond sans session, avec les en-têtes de sécurité', async () => {
    const health = await fetch(`${harness.url}/healthz`);
    expect(health.status).toBe(200);
    expect(health.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(health.headers.get('x-content-type-options')).toBe('nosniff');
    const ready = await fetch(`${harness.url}/readyz`);
    expect(await ready.json()).toEqual({
      status: 'ready',
      checks: { database: 'ok', redis: 'ok' },
    });
  });

  it('prolonge la trace reçue et ignore l identifiant de corrélation du client', async () => {
    const traceId = newTraceId();
    const response = await fetch(`${harness.url}/healthz`, {
      headers: {
        traceparent: `00-${traceId}-${newSpanId()}-01`,
        'x-correlation-id': '018f1c2d-3e4f-7000-8000-000000000000',
      },
    });
    expect(response.headers.get('traceparent')).toContain(traceId);
    expect(response.headers.get('x-correlation-id')).not.toContain('018f1c2d');
  });

  it('compte par motif de route, jamais par adresse', async () => {
    await fetch(`${harness.url}/v1/products/secret-dans-l-adresse`);
    await fetch(`${harness.url}/inconnu/jeton-abc`);
    const output = await (await fetch(`${harness.url}/v1/metrics`)).text();
    expect(output).toContain('route="/v1/products/:slug"');
    expect(output).toContain('route="unmatched"');
    expect(output).not.toContain('secret-dans-l-adresse');
    expect(output).not.toContain('jeton-abc');
  });
});
