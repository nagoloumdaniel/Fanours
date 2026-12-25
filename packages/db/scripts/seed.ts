import { seed } from '../src/seed.js';

const databaseUrl = process.env['DATABASE_MIGRATION_URL'];
const appEnv = process.env['APP_ENV'];

if (databaseUrl === undefined || databaseUrl.length === 0) {
  process.stderr.write('DATABASE_MIGRATION_URL est requis pour le seed.\n');
  process.exitCode = 1;
} else {
  // Le compte de démonstration n'existe jamais hors local et test.
  await seed(databaseUrl, { demoUser: appEnv === 'local' || appEnv === 'test' });
  process.stdout.write('Seed termine.\n');
}
