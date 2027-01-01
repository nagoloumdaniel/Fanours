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
  MFA_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
  LOG_HASH_KEY: 'l'.repeat(32),
  CONSENT_SECRET: 'c'.repeat(32),
  KMS_KEY_ARN: 'k',
  EMAIL_PROVIDER: 'stub',
  EMAIL_API_KEY: 'x',
  PAYMENT_PROVIDER: 'stripe',
  PAYMENT_API_KEY: 'x',
  PAYMENT_WEBHOOK_SECRET: 'w'.repeat(16),
  SHIPPING_PROVIDER: 'carrier',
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

/** Ce qu'une plateforme réelle exige en plus. */
const real = {
  APP_BASE_URL: 'https://a.example',
  CDN_BASE_URL: 'https://cdn.example',
  S3_ENDPOINT: 'https://s3.example',
  EMAIL_PROVIDER: 'resend',
  EMAIL_FROM: 'Fanours <no-reply@a.example>',
  PAYMENT_API_KEY: 'sk_test_cle_de_test',
  PAYMENT_WEBHOOK_SECRET: 'whsec_secret_de_test_0123456789',
  API_PROXY_SECRET: 'p'.repeat(32),
  // Sans cela, la clé de test ci-dessus est refusée en production.
  ALLOW_TEST_PAYMENT_KEY: 'true',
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

describe('paiement', () => {
  it('refuse le bac à sable en staging et production', () => {
    for (const APP_ENV of ['staging', 'production']) {
      const source = { ...validEnv, APP_ENV, PAYMENT_PROVIDER: 'sandbox' };
      expect(() => parseEnv(source)).toThrow(/PAYMENT_PROVIDER/);
      const carrier = { ...validEnv, APP_ENV, SHIPPING_PROVIDER: 'sandbox' };
      expect(() => parseEnv(carrier)).toThrow(/SHIPPING_PROVIDER/);
    }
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

describe('CORS_ORIGINS', () => {
  it('est la source unique des origines, en liste', () => {
    const env = parseEnv({
      ...validEnv,
      CORS_ORIGINS: 'http://localhost:3000, https://a.example:8443',
    });
    expect(env.CORS_ORIGINS).toEqual(['http://localhost:3000', 'https://a.example:8443']);
    expect(envMatrix({ APP_ENV: 'local' })).not.toHaveProperty('corsAllowedOrigins');
  });

  it.each([
    '*',
    'https://*.example.com',
    'null',
    'https://a.example/',
    'https://a.example/path',
    'https://u:p@a.example',
    'ftp://a.example',
    'a.example',
    ' , ',
  ])('refuse %s', (origins) => {
    expect(() => parseEnv({ ...validEnv, CORS_ORIGINS: origins })).toThrow(/CORS_ORIGINS/);
  });
});

describe('DATABASE_MIGRATION_URL', () => {
  it('reste facultative, vide comprise', () => {
    expect(
      parseEnv({ ...validEnv, DATABASE_MIGRATION_URL: '' }).DATABASE_MIGRATION_URL,
    ).toBeUndefined();
  });

  it('refuse le meme compte que DATABASE_URL, sans recopier la valeur', () => {
    const run = () =>
      parseEnv({ ...validEnv, DATABASE_MIGRATION_URL: 'postgres://u:secret@localhost:5432/db' });
    expect(run).toThrow(/DATABASE_MIGRATION_URL/);
    expect(run).not.toThrow(/secret/);
  });

  it('accepte un compte distinct', () => {
    const url = 'postgres://owner:p@localhost:5432/db';
    expect(parseEnv({ ...validEnv, DATABASE_MIGRATION_URL: url }).DATABASE_MIGRATION_URL).toBe(url);
  });
});

describe('protocoles des URL', () => {
  it.each([
    ['APP_BASE_URL', 'javascript:alert(1)'],
    ['APP_BASE_URL', 'localhost:3000'],
    ['CDN_BASE_URL', 'ftp://cdn.example'],
    ['S3_ENDPOINT', 'mailto:a@b.com'],
    ['DATABASE_URL', 'http://localhost:5432/db'],
    ['DATABASE_URL', 'postgres:db'],
    ['REDIS_URL', 'http://localhost:6379'],
  ])('refuse %s = %s', (name, value) => {
    expect(() => parseEnv({ ...validEnv, [name]: value })).toThrow(new RegExp(name));
  });

  it('accepte postgresql et rediss', () => {
    const run = () =>
      parseEnv({ ...validEnv, DATABASE_URL: 'postgresql://h/db', REDIS_URL: 'rediss://h:6379' });
    expect(run).not.toThrow();
  });

  it.each(['staging', 'production'])('exige https en %s', (APP_ENV) => {
    const secure = { ...validEnv, ...real, APP_ENV, TRUST_PROXY_HOPS: '1' };
    expect(() => parseEnv(secure)).not.toThrow();
    for (const name of ['APP_BASE_URL', 'CDN_BASE_URL', 'S3_ENDPOINT']) {
      expect(() => parseEnv({ ...secure, [name]: 'http://a.example' })).toThrow(new RegExp(name));
    }
  });
});

describe('API_PROXY_SECRET', () => {
  it.each(['staging', 'production'])('est exigé en %s', (APP_ENV) => {
    const deployed = { ...validEnv, ...real, APP_ENV, TRUST_PROXY_HOPS: '1' };
    for (const API_PROXY_SECRET of [undefined, '', 'court']) {
      expect(() => parseEnv({ ...deployed, API_PROXY_SECRET })).toThrow(/API_PROXY_SECRET/);
    }
  });
});

describe('TRUST_PROXY_HOPS', () => {
  const deployed = { ...validEnv, ...real };

  it('vaut 0 par défaut en local et en test', () => {
    expect(parseEnv(validEnv).TRUST_PROXY_HOPS).toBe(0);
    expect(parseEnv({ ...validEnv, TRUST_PROXY_HOPS: '' }).TRUST_PROXY_HOPS).toBe(0);
  });

  it.each(['staging', 'production'])('est obligatoire en %s', (APP_ENV) => {
    for (const TRUST_PROXY_HOPS of [undefined, '']) {
      expect(() => parseEnv({ ...deployed, APP_ENV, TRUST_PROXY_HOPS })).toThrow(
        /TRUST_PROXY_HOPS/,
      );
    }
    expect(parseEnv({ ...deployed, APP_ENV, TRUST_PROXY_HOPS: '1' }).TRUST_PROXY_HOPS).toBe(1);
    expect(parseEnv({ ...deployed, APP_ENV, TRUST_PROXY_HOPS: '0' }).TRUST_PROXY_HOPS).toBe(0);
  });
});

describe.each(['staging', 'production'])('fournisseurs en %s', (APP_ENV) => {
  const deployed = { ...validEnv, ...real, APP_ENV, TRUST_PROXY_HOPS: '1' };

  it.each([
    ['EMAIL_PROVIDER', 'stub'],
    ['EMAIL_FROM', ''],
    ['EMAIL_FROM', 'Fanours'],
    ['EMAIL_API_KEY', ''],
    ['S3_BUCKET_PRIVATE', 'pub'],
    ['S3_ACCESS_KEY_ID', ''],
    ['S3_SECRET_ACCESS_KEY', ''],
  ])('refuse de démarrer avec %s = « %s »', (name, value) => {
    expect(() => parseEnv(deployed)).not.toThrow();
    expect(() => parseEnv({ ...deployed, [name]: value })).toThrow(new RegExp(name));
  });
});

describe('ALLOW_UNSCANNED_UPLOADS', () => {
  it('reste fermé par défaut et n’accepte que « true » ou « false »', () => {
    expect(parseEnv(validEnv).ALLOW_UNSCANNED_UPLOADS).toBe(false);
    for (const [value, expected] of [
      ['', false],
      ['false', false],
      ['true', true],
    ] as const) {
      const env = parseEnv({ ...validEnv, ALLOW_UNSCANNED_UPLOADS: value });
      expect(env.ALLOW_UNSCANNED_UPLOADS).toBe(expected);
    }
    for (const value of ['1', 'yes', 'TRUE']) {
      expect(() => parseEnv({ ...validEnv, ALLOW_UNSCANNED_UPLOADS: value })).toThrow(
        /ALLOW_UNSCANNED_UPLOADS/,
      );
    }
  });
});

describe('antivirus', () => {
  it('est facultatif, sur le port de clamd par défaut', () => {
    expect(parseEnv(validEnv)).toMatchObject({ CLAMAV_HOST: '', CLAMAV_PORT: 3310 });
    expect(parseEnv({ ...validEnv, CLAMAV_HOST: '', CLAMAV_PORT: '' }).CLAMAV_PORT).toBe(3310);
    expect(parseEnv({ ...validEnv, CLAMAV_HOST: 'clamav', CLAMAV_PORT: '3311' })).toMatchObject({
      CLAMAV_HOST: 'clamav',
      CLAMAV_PORT: 3311,
    });
  });

  it.each([
    ['CLAMAV_PORT', '0'],
    ['CLAMAV_PORT', '70000'],
    ['CLAMAV_PORT', 'clamd'],
    ['CLAMAV_HOST', 'tcp://clamav:3310'],
  ])('refuse %s = « %s »', (name, value) => {
    expect(() => parseEnv({ ...validEnv, [name]: value })).toThrow(new RegExp(name));
  });
});

describe('clés Stripe', () => {
  const issues = (overrides: Record<string, string>) => () =>
    parseEnv({ ...validEnv, ...overrides });

  it('refuse une clé de production hors production', () => {
    for (const PAYMENT_API_KEY of ['sk_live_x', 'rk_live_x']) {
      for (const APP_ENV of ['local', 'test']) {
        expect(issues({ APP_ENV, PAYMENT_API_KEY })).toThrow(/PAYMENT_API_KEY/);
      }
      expect(
        issues({ ...real, APP_ENV: 'staging', TRUST_PROXY_HOPS: '1', PAYMENT_API_KEY }),
      ).toThrow(/PAYMENT_API_KEY/);
      const production = { ...real, APP_ENV: 'production', TRUST_PROXY_HOPS: '1' };
      expect(issues({ ...production, PAYMENT_API_KEY })).not.toThrow();
    }
  });

  it('refuse une clé de test en production sans autorisation écrite', () => {
    const production = { ...real, APP_ENV: 'production', TRUST_PROXY_HOPS: '1' };
    for (const PAYMENT_API_KEY of ['sk_test_x', 'rk_test_x']) {
      const source = { ...production, PAYMENT_API_KEY, ALLOW_TEST_PAYMENT_KEY: '' };
      expect(issues(source)).toThrow(/PAYMENT_API_KEY/);
      expect(issues({ ...source, ALLOW_TEST_PAYMENT_KEY: 'false' })).toThrow(/PAYMENT_API_KEY/);
      expect(issues({ ...source, ALLOW_TEST_PAYMENT_KEY: 'true' })).not.toThrow();
      expect(issues({ ...source, APP_ENV: 'staging' })).not.toThrow();
    }
  });

  it('exige clé et secret Stripe en staging et production', () => {
    for (const APP_ENV of ['staging', 'production']) {
      const base = { ...real, APP_ENV, TRUST_PROXY_HOPS: '1' };
      expect(issues(base)).not.toThrow();
      expect(issues({ ...base, PAYMENT_API_KEY: 'x' })).toThrow(/PAYMENT_API_KEY/);
      expect(issues({ ...base, PAYMENT_WEBHOOK_SECRET: 'w'.repeat(16) })).toThrow(
        /PAYMENT_WEBHOOK_SECRET/,
      );
    }
    // En local, une configuration incomplète laisse le paiement indisponible.
    expect(issues({ PAYMENT_API_KEY: 'x' })).not.toThrow();
  });
});
