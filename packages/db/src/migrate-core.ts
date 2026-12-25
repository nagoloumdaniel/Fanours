import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Pool, PoolClient } from 'pg';

export interface AppliedMigration {
  readonly version: string;
  readonly checksum: string;
  readonly durationMs: number;
  readonly status: 'applied' | 'skipped';
}

export interface MigrationOptions {
  readonly directory: string;
  readonly client: Pool;
  readonly logger?: { info: (message: string) => void; error: (message: string) => void };
}

const MIGRATION_FILE_PATTERN = /^(\d{4})_[a-z0-9_]+\.sql$/;

interface Migration {
  readonly version: string;
  readonly file: string;
  readonly content: string;
  readonly checksum: string;
}

async function readMigrations(directory: string): Promise<Migration[]> {
  const files = (await readdir(directory)).filter((name) => name.endsWith('.sql')).sort();
  const seen = new Set<string>();
  return Promise.all(
    files.map((file) => {
      const version = MIGRATION_FILE_PATTERN.exec(file)?.[1];
      if (version === undefined) throw new Error(`Nom de migration invalide : ${file}.`);
      if (seen.has(version)) throw new Error(`Numero de migration en double : ${version}.`);
      seen.add(version);
      return readFile(join(directory, file), 'utf8').then((raw) => {
        // Fins de ligne normalisées : même checksum sous Windows et en CI.
        const content = raw.replace(/\r\n/g, '\n');
        const checksum = createHash('sha256').update(content, 'utf8').digest('hex');
        return { version, file, content, checksum };
      });
    }),
  );
}

// shortcut: chaque migration est transactionnelle, donc pas de CREATE INDEX
// CONCURRENTLY ; à gérer avant le premier index sur une table > 100 000 lignes.
async function apply(conn: PoolClient, migration: Migration): Promise<number> {
  const started = Date.now();
  await conn.query('BEGIN');
  try {
    await conn.query(migration.content);
    const durationMs = Date.now() - started;
    await conn.query(
      'INSERT INTO schema_migrations (version, checksum, duration_ms) VALUES ($1, $2, $3)',
      [migration.version, migration.checksum, durationMs],
    );
    await conn.query('COMMIT');
    return durationMs;
  } catch (error) {
    await conn.query('ROLLBACK');
    throw error;
  }
}

export async function migrate(options: MigrationOptions): Promise<AppliedMigration[]> {
  const logger = options.logger ?? { info: () => undefined, error: () => undefined };
  const migrations = await readMigrations(options.directory);
  const conn = await options.client.connect();
  try {
    // Un seul runner à la fois (deux instances qui démarrent ensemble).
    await conn.query(`SELECT pg_advisory_lock(hashtext('fanours.migrate'))`);
    await conn.query(
      'CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now(), duration_ms integer NOT NULL DEFAULT 0)',
    );
    const existing = await conn.query<{ version: string; checksum: string }>(
      'SELECT version, checksum FROM schema_migrations',
    );
    const applied = new Map(existing.rows.map((row) => [row.version, row.checksum]));

    const missing = [...applied.keys()].filter((v) => !migrations.some((m) => m.version === v));
    if (missing.length > 0) {
      throw new Error(`Migration ${missing.join(', ')} appliquee mais absente du dossier.`);
    }

    // Toute altération est détectée avant d'appliquer quoi que ce soit.
    for (const { version, file, checksum } of migrations) {
      const known = applied.get(version);
      if (known !== undefined && known !== checksum) {
        throw new Error(
          `Migration ${version} (${file}) modifiee apres application : ` +
            `checksum attendu ${known}, calcule ${checksum}. Les migrations sont append-only.`,
        );
      }
    }

    const results: AppliedMigration[] = [];
    for (const migration of migrations) {
      const { version, file, checksum } = migration;
      if (applied.has(version)) {
        results.push({ version, checksum, durationMs: 0, status: 'skipped' });
        logger.info(`Migration ${version} deja appliquee, ignoree.`);
        continue;
      }
      try {
        const durationMs = await apply(conn, migration);
        results.push({ version, checksum, durationMs, status: 'applied' });
        logger.info(`Migration ${version} (${file}) appliquee en ${durationMs} ms.`);
      } catch (error) {
        logger.error(`Migration ${version} (${file}) echouee : ${String(error)}`);
        throw error;
      }
    }
    return results;
  } finally {
    // Détruit la connexion : libère le verrou et les réglages SET de session.
    conn.release(true);
  }
}
