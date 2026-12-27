import { createHash, randomBytes } from 'node:crypto';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as core from './schema.js';
import * as commerce from './schema-commerce.js';
import * as compliance from './schema-compliance.js';

const schema = { ...core, ...commerce, ...compliance };

export type Database = NodePgDatabase<typeof schema>;
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

function isNeonPooler(connectionString: string): boolean {
  return /@[^/?@]*-pooler\.[^/?@]*\.neon\.tech(?=[:/?]|$)/.test(connectionString);
}

export function createPool(connectionString: string): Pool {
  const pool = new Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    // Une requête qui s'emballe rend sa connexion. Les migrations fixent leur propre borne.
    // Le pooler de Neon refuse ce paramètre de démarrage : la borne est alors posée
    // sur le compte applicatif (ops/runbooks/mise-en-production.md).
    ...(isNeonPooler(connectionString) ? {} : { statement_timeout: 10_000 }),
    application_name: 'fanours',
  });
  // Sans écouteur, une connexion inactive coupée (redémarrage de la base) arrête le processus.
  pool.on('error', (error: Error & { code?: string }) => {
    process.stderr.write(`Connexion PostgreSQL perdue (${error.code ?? error.name}).\n`);
  });
  return pool;
}

/** Sans borne, une requête emballée garde sa connexion : refus de démarrer. */
export async function assertStatementTimeout(pool: {
  query(text: string): Promise<{ rows: unknown[] }>;
}): Promise<void> {
  const { rows } = await pool.query('SHOW statement_timeout');
  const [row] = rows as { statement_timeout?: string }[];
  if (!row?.statement_timeout || row.statement_timeout === '0') {
    throw new Error(
      'statement_timeout à 0 : posez-le sur le compte applicatif (ALTER ROLE … SET statement_timeout).',
    );
  }
}

export function createDb(pool: Pool): Database {
  return drizzle(pool, { schema });
}

export function newOpaqueToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export async function withTransaction<T>(
  database: Database,
  callback: (tx: Transaction) => Promise<T>,
): Promise<T> {
  return database.transaction(callback);
}
