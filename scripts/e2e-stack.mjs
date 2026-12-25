// Pile jetable des tests E2E : bases neuves, secrets aléatoires, API sur 4010.
import { randomBytes } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BUILD_DEPENDENCIES,
  pnpm,
  removeContainer,
  root,
  run,
  startDatabases,
} from './local-stack.mjs';

const secret = () => randomBytes(32).toString('hex');
const prefix = 'fanours-e2e';
const env = {
  ...process.env,
  APP_ENV: 'test',
  APP_BASE_URL: 'http://localhost:3000',
  CORS_ORIGINS: 'http://localhost:3000',
  DATABASE_URL: `postgres://fanours_e2e:${secret()}@127.0.0.1:5432/fanours`,
  DATABASE_MIGRATION_URL: `postgres://fanours_owner:${secret()}@127.0.0.1:5432/fanours`,
  REDIS_URL: 'redis://127.0.0.1:6379',
  SESSION_SECRET: secret(),
  LOG_HASH_KEY: secret(),
  CONSENT_SECRET: secret(),
  MFA_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  // Chaque test se présente avec sa propre adresse pour ne pas partager les limites.
  TRUST_PROXY_HOPS: '1',
  KMS_KEY_ARN: 'e2e',
  EMAIL_PROVIDER: 'e2e',
  EMAIL_API_KEY: 'e2e',
  PAYMENT_PROVIDER: 'e2e',
  PAYMENT_API_KEY: 'e2e',
  PAYMENT_WEBHOOK_SECRET: secret(),
  WEB_SERVER_KEY: secret(),
  SHIPPING_PROVIDER: 'e2e',
  SHIPPING_API_KEY: 'e2e',
  S3_ENDPOINT: 'http://127.0.0.1:9',
  S3_REGION: 'e2e',
  S3_BUCKET_PUBLIC: 'e2e',
  S3_BUCKET_PRIVATE: 'e2e',
  S3_ACCESS_KEY_ID: 'e2e',
  S3_SECRET_ACCESS_KEY: 'e2e',
  CDN_BASE_URL: 'http://127.0.0.1:9',
  SENTRY_DSN: '',
  OTEL_EXPORTER_OTLP_ENDPOINT: '',
  ANALYTICS_WRITE_KEY: 'e2e',
  PORT: '4010',
  MAIL_DIR: join(root, '.local', 'e2e', `mail-${Date.now()}`),
};

removeContainer(`${prefix}-postgres`);
removeContainer(`${prefix}-redis`);
// Port 0 : Docker en choisit un libre.
const ports = await startDatabases(prefix, env, { postgres: '', redis: '' });
const withPort = (url, port) => Object.assign(new URL(url), { port: String(port) }).href;
env.DATABASE_URL = withPort(env.DATABASE_URL, ports.postgresPort);
env.DATABASE_MIGRATION_URL = withPort(env.DATABASE_MIGRATION_URL, ports.postgresPort);
env.REDIS_URL = withPort(env.REDIS_URL, ports.redisPort);

// Le cache de données de Next survit aux builds : il citerait les identifiants d'une base détruite.
rmSync(join(root, 'apps/web/.next/cache/fetch-cache'), { recursive: true, force: true });
pnpm(BUILD_DEPENDENCIES);
// Catalogue fictif : la base jetable est locale et porte le repère exigé par le seed.
pnpm('--filter @fanours/db exec tsx scripts/local-setup.ts', { ...env, APP_ENV: 'local' });

mkdirSync(join(root, '.local', 'e2e'), { recursive: true });
// Lu par les tests : boîte aux lettres et connexion propriétaire de la base jetable.
writeFileSync(
  join(root, '.local', 'e2e', 'state.json'),
  JSON.stringify({ mailDir: env.MAIL_DIR, ownerUrl: env.DATABASE_MIGRATION_URL }),
);
run(process.execPath, ['apps/worker/dist/main.js'], env);
run(process.execPath, ['apps/api/scripts/dev-server.mjs'], env).on('exit', (code) =>
  process.exit(code ?? 0),
);
