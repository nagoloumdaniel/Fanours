import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seed } from '../seed.js';
import { startDatabase, type TestDatabase } from './support.js';

let database: TestDatabase;
beforeAll(async () => {
  database = await startDatabase();
  await seed(database.url);
  await database.pool.query(
    `INSERT INTO "user" (email, email_normalized, email_verified_at)
     VALUES ('equipe@fanours.test', 'equipe@fanours.test', now())`,
  );
});
afterAll(async () => {
  await database.stop();
});

const script = fileURLToPath(new URL('../../scripts/local-admin.ts', import.meta.url));
const tsx = createRequire(import.meta.url).resolve('tsx/cli');
const run = () =>
  execFileSync(process.execPath, [tsx, script, 'equipe@fanours.test', 'super_admin'], {
    env: { ...process.env, APP_ENV: 'local', DATABASE_MIGRATION_URL: database.url },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
const count = async (sql: string) =>
  (await database.pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${sql}`)).rows[0]!.n;

describe('script admin:local', () => {
  it('refuse une base sans repère local : un tunnel arrive aussi par localhost', async () => {
    expect(run).toThrow(/repère/);
    expect(await count('user_role')).toBe(0);
    expect(await count('auth_token')).toBe(0);
  });

  it('journalise l’attribution', async () => {
    await database.pool.query(
      `DO $$ BEGIN EXECUTE format('ALTER DATABASE %I SET fanours.local_database = %L',
         current_database(), 'on'); END $$`,
    );
    run();
    expect(await count('user_role')).toBe(1);
    expect(
      await count(`audit_log WHERE action = 'role.granted_locally'
        AND metadata->'roles' = '["super_admin"]'::jsonb`),
    ).toBe(1);
  });
});
