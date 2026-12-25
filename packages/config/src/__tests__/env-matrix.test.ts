import { describe, expect, it } from 'vitest';
import { envMatrix } from '../env-matrix.js';
import { parseEnv } from '../env-schema.js';
import { evaluateFlag, hashToBucket } from '../feature-flags.js';

const validEnv = {
  APP_ENV: 'test',
  APP_BASE_URL: 'http://localhost:3000',
  CORS_ORIGINS: 'http://localhost:3000',
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
  SESSION_SECRET: 's'.repeat(32),
  LOG_HASH_KEY: 'l'.repeat(32),
  CONSENT_SECRET: 'c'.repeat(32),
  KMS_KEY_ARN: 'k',
  EMAIL_PROVIDER: 'stub',
  EMAIL_API_KEY: 'x',
  PAYMENT_PROVIDER: 'stub',
  PAYMENT_API_KEY: 'x',
  PAYMENT_WEBHOOK_SECRET: 'w'.repeat(16),
  SHIPPING_PROVIDER: 'stub',
  SHIPPING_API_KEY: 'x',
  S3_ENDPOINT: 'http://localhost:9000',
  S3_REGION: 'local',
  S3_BUCKET_PUBLIC: 'pub',
  S3_BUCKET_PRIVATE: 'priv',
  S3_ACCESS_KEY_ID: 'x',
  S3_SECRET_ACCESS_KEY: 'x',
  CDN_BASE_URL: 'http://localhost:9000/pub',
  SENTRY_DSN: '',
  OTEL_EXPORTER_OTLP_ENDPOINT: '',
  ANALYTICS_WRITE_KEY: 'x',
};

describe('parseEnv', () => {
  it('ignore les variables systeme etrangeres au schema', () => {
    const env = parseEnv({ ...validEnv, PATH: '/usr/bin' });
    expect(env.APP_ENV).toBe('test');
    expect(env).not.toHaveProperty('PATH');
  });

  it('nomme la variable en cause sans recopier sa valeur', () => {
    const run = () => parseEnv({ ...validEnv, SESSION_SECRET: 'trop-court' });
    expect(run).toThrow(/SESSION_SECRET/);
    expect(run).not.toThrow(/trop-court/);
  });
});

describe('envMatrix', () => {
  it('refuse un APP_ENV inconnu', () => {
    expect(() => envMatrix({ APP_ENV: 'prod' })).toThrow(/APP_ENV invalide/);
    expect(() => envMatrix({ APP_ENV: 'toString' })).toThrow(/APP_ENV invalide/);
  });

  it('active HSTS en production et le cookie secure en staging et production', () => {
    expect(envMatrix({ APP_ENV: 'production' }).hstsEnabled).toBe(true);
    expect(envMatrix({ APP_ENV: 'production' }).sessionCookieSecure).toBe(true);
    expect(envMatrix({ APP_ENV: 'staging' }).hstsEnabled).toBe(false);
    expect(envMatrix({ APP_ENV: 'staging' }).sessionCookieSecure).toBe(true);
    expect(envMatrix({ APP_ENV: 'local' }).sessionCookieSecure).toBe(false);
  });

  it('echantillonne les traces a 10 pour cent en production', () => {
    expect(envMatrix({ APP_ENV: 'production' }).traceSampleRatio).toBe(0.1);
  });
});

describe('evaluateFlag', () => {
  it('retourne false pour un drapeau inconnu', () => {
    const result = evaluateFlag({ flags: {}, subjectId: 'u1', env: 'production' }, 'mfa_passkeys');
    expect(result).toBe(false);
  });

  it('active un drapeau explicitement a true', () => {
    const result = evaluateFlag(
      { flags: { mfa_passkeys: true }, subjectId: 'u1', env: 'production' },
      'mfa_passkeys',
    );
    expect(result).toBe(true);
  });

  it('laisse eteint un drapeau a false dans tous les environnements', () => {
    for (const env of ['local', 'test', 'production']) {
      for (let index = 0; index < 200; index += 1) {
        const context = { flags: { mfa_passkeys: false }, subjectId: `u${index}`, env };
        expect(evaluateFlag(context, 'mfa_passkeys')).toBe(false);
      }
    }
  });

  it('repartit de facon deterministe entre les seaux', () => {
    const first = hashToBucket('mfa_passkeys:user-42', 100);
    expect(hashToBucket('mfa_passkeys:user-42', 100)).toBe(first);
    expect(first).toBeGreaterThanOrEqual(0);
    expect(first).toBeLessThan(100);
  });
});
