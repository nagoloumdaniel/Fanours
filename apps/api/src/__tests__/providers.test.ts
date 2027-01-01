// Quels fournisseurs une configuration branche.
import { resendSender } from '@fanours/mail';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../common/config.js';
import { composeMail, providerMailer } from '../common/mailer.js';

const env = {
  APP_BASE_URL: 'https://a.example',
  CORS_ORIGINS: 'https://a.example',
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
  SESSION_SECRET: 's'.repeat(32),
  MFA_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
  LOG_HASH_KEY: 'l'.repeat(32),
  CONSENT_SECRET: 'c'.repeat(32),
  KMS_KEY_ARN: 'k',
  EMAIL_PROVIDER: 'resend',
  EMAIL_API_KEY: 're_test',
  EMAIL_FROM: 'Fanours <no-reply@a.example>',
  PAYMENT_PROVIDER: 'stripe',
  PAYMENT_API_KEY: 'sk_test_cle_de_test',
  PAYMENT_WEBHOOK_SECRET: `whsec_${'w'.repeat(16)}`,
  SHIPPING_PROVIDER: 'carrier',
  SHIPPING_API_KEY: 'x',
  S3_ENDPOINT: 'https://s3.example',
  S3_REGION: 'auto',
  S3_BUCKET_PUBLIC: 'pub',
  S3_BUCKET_PRIVATE: 'priv',
  S3_ACCESS_KEY_ID: 'x',
  S3_SECRET_ACCESS_KEY: 'x',
  CDN_BASE_URL: 'https://a.example',
  SENTRY_DSN: '',
  OTEL_EXPORTER_OTLP_ENDPOINT: '',
  ANALYTICS_WRITE_KEY: 'x',
  TRUST_PROXY_HOPS: '1',
  API_PROXY_SECRET: 'p'.repeat(32),
};

afterEach(() => vi.unstubAllGlobals());

describe('fournisseurs', () => {
  it('branche Resend et le stockage objet en production, rien en local ni en test', () => {
    const production = { ...env, APP_ENV: 'production', ALLOW_TEST_PAYMENT_KEY: 'true' };
    const real = loadConfig(production).app;
    expect(real.email).toEqual({ apiKey: 're_test', from: 'Fanours <no-reply@a.example>' });
    expect(real.objectStorage).toMatchObject({ publicBucket: 'pub', privateBucket: 'priv' });
    for (const APP_ENV of ['local', 'test']) {
      const app = loadConfig({ ...env, APP_ENV }).app;
      expect(app.email).toBeUndefined();
      expect(app.objectStorage).toBeUndefined();
    }
  });

  it.each(['mfa_changed', 'password_reset'] as const)(
    'remet %s à Resend, une clé par message et la même à la reprise',
    async (kind) => {
      const fetch = vi
        .fn()
        .mockResolvedValueOnce(new Response('{}', { status: 500 }))
        .mockImplementation(() => Promise.resolve(new Response('{}')));
      vi.stubGlobal('fetch', fetch);
      const mailer = providerMailer(
        resendSender({ apiKey: 're_test', from: 'no-reply@a.example', retryDelayMs: 1 }),
      );
      const mail = composeMail(kind, 'client@example.test', 'fr-FR', 'https://a.example');
      await mailer.send(mail);
      await mailer.send(mail);
      const keys = fetch.mock.calls.map(([, init]) =>
        new Headers((init as RequestInit).headers).get('idempotency-key'),
      );
      expect(keys).toHaveLength(3);
      expect(keys[1]).toBe(keys[0]);
      expect(keys[2]).not.toBe(keys[0]);
    },
  );
});
