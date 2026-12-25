import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import type { Pool } from 'pg';
import { createPool } from '../client.js';
import { migrate } from '../migrate-core.js';

export const migrationsDir = fileURLToPath(new URL('../../migrations', import.meta.url));

export interface TestDatabase {
  readonly pool: Pool;
  readonly url: string;
  readonly stop: () => Promise<void>;
}

/** PostgreSQL 16 jetable ; `migrated: false` laisse la base vide. */
export async function startDatabase({ migrated = true } = {}): Promise<TestDatabase> {
  const container = await new PostgreSqlContainer('postgres:16-alpine')
    .withName(`fanours-test-${randomUUID()}`)
    .start();
  const url = container.getConnectionUri();
  const pool = createPool(url);
  if (migrated) await migrate({ directory: migrationsDir, client: pool });
  return {
    pool,
    url,
    stop: async () => {
      await pool.end();
      await container.stop();
    },
  };
}
