import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashToken } from '../client.js';
import { seed } from '../seed.js';
import { startDatabase, type TestDatabase } from './support.js';

let database: TestDatabase;
beforeAll(async () => {
  database = await startDatabase();
  await seed(database.url);
  await database.pool.query(
    `INSERT INTO "user" (email, email_normalized, email_verified_at)
     VALUES ('op@fanours.test', 'op@fanours.test', now())`,
  );
  await database.pool.query(
    `INSERT INTO user_role (user_id, role_code, is_bootstrap)
     SELECT id, 'super_admin', true FROM "user" WHERE email_normalized = 'op@fanours.test'`,
  );
});
afterAll(async () => {
  await database.stop();
});

const script = fileURLToPath(new URL('../../scripts/mfa-token.ts', import.meta.url));
const tsx = createRequire(import.meta.url).resolve('tsx/cli');
const run = (email: string) =>
  execFileSync(process.execPath, [tsx, script, email], {
    env: { ...process.env, DATABASE_MIGRATION_URL: database.url },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

describe('script mfa:token', () => {
  it('affiche une seule fois un jeton court, stocké haché', async () => {
    const tokens = run('OP@fanours.test').match(/^[\w-]{43}$/gm) ?? [];
    expect(tokens).toHaveLength(1);
    const { rows } = await database.pool.query(
      `SELECT token_hash, expires_at <= now() + interval '15 minutes' AS short
         FROM auth_token WHERE purpose = 'mfa_enrollment' AND consumed_at IS NULL`,
    );
    expect(rows).toEqual([{ token_hash: hashToken(tokens[0]!), short: true }]);
  });

  it('échoue pour un compte inconnu', () => {
    expect(() => run('absent@fanours.test')).toThrow();
  });
});
