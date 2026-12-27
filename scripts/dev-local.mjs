// pnpm dev:local : bases locales, migrations, API sur 4000, worker et site sur 3000.
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { join } from 'node:path';
import {
  BUILD_DEPENDENCIES,
  pnpm,
  root,
  run,
  startAntivirus,
  startDatabases,
} from './local-stack.mjs';

process.loadEnvFile(join(root, '.env'));
const env = { ...process.env };
// Clé éphémère partagée par le site et l'API quand .env n'en fixe pas.
env.WEB_SERVER_KEY ||= randomBytes(32).toString('hex');
if (env.APP_ENV !== 'local') throw new Error('dev:local exige APP_ENV=local dans .env.');
const hosts = ['DATABASE_URL', 'DATABASE_MIGRATION_URL', 'REDIS_URL'];
for (const name of hosts) {
  if (!['localhost', '127.0.0.1'].includes(new URL(env[name]).hostname)) {
    throw new Error(`${name} doit pointer vers localhost.`);
  }
}

const isFree = (port) =>
  new Promise((resolve) => {
    const server = createServer()
      .once('error', () => resolve(false))
      .once('listening', () => server.close(() => resolve(true)))
      .listen(port, '127.0.0.1');
  });
for (const port of [3000, 4000]) {
  if (!(await isFree(port))) throw new Error(`Le port ${port} est occupé : libérez-le.`);
}

await startDatabases('fanours-local', env, {
  postgres: Number(new URL(env.DATABASE_URL).port || 5432),
  redis: Number(new URL(env.REDIS_URL).port || 6379),
});
if (env.CLAMAV_HOST) {
  if (!['localhost', '127.0.0.1'].includes(env.CLAMAV_HOST)) {
    throw new Error('CLAMAV_HOST doit pointer vers localhost, ou rester vide.');
  }
  startAntivirus('fanours-local-clamav', Number(env.CLAMAV_PORT || 3310));
  console.log('ClamAV démarre : les dépôts sont refusés tant qu’il charge (1 à 3 minutes).');
}
pnpm(BUILD_DEPENDENCIES);
pnpm('--filter @fanours/db exec tsx scripts/local-setup.ts', env);

const children = [
  run(process.execPath, ['apps/api/scripts/dev-server.mjs'], {
    ...env,
    MAIL_DIR: join(root, '.local', 'mail'),
    DOCUMENTS_DIR: join(root, '.local', 'documents'),
    PORT: '4000',
  }),
  run(process.execPath, ['apps/worker/dist/main.js'], {
    ...env,
    MAIL_DIR: join(root, '.local', 'mail'),
  }),
  run(
    process.execPath,
    [
      'apps/web/node_modules/next/dist/bin/next',
      'dev',
      'apps/web',
      '-H',
      'localhost',
      '-p',
      '3000',
    ],
    {
      ...env,
      API_URL: 'http://127.0.0.1:4000',
    },
  ),
];
const stop = () => children.forEach((child) => child.kill());
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
children.forEach((child) => child.on('exit', (code) => (stop(), (process.exitCode = code ?? 0))));
