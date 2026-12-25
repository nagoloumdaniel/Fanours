// Base locale : migrations, compte de connexion de l'application, données de référence.
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { isLocalDatabaseUrl, seedDemoCatalog } from '../src/demo-seed.js';
import { migrate } from '../src/migrate-core.js';
import { seed } from '../src/seed.js';

const ownerUrl = process.env['DATABASE_MIGRATION_URL'];
const appUrl = process.env['DATABASE_URL'];

async function main(): Promise<void> {
  if (!ownerUrl || !appUrl) throw new Error('DATABASE_URL et DATABASE_MIGRATION_URL requis.');
  // Les migrations et le seed passent par l'adresse du propriétaire : les deux sont vérifiées.
  if (!isLocalDatabaseUrl(appUrl) || !isLocalDatabaseUrl(ownerUrl)) {
    throw new Error('local-setup ne modifie qu’une base locale.');
  }
  const app = new URL(appUrl);
  const pool = new Pool({ connectionString: ownerUrl, max: 1 });
  try {
    await migrate({
      directory: fileURLToPath(new URL('../migrations', import.meta.url)),
      client: pool,
    });
    const client = await pool.connect();
    try {
      const role = client.escapeIdentifier(decodeURIComponent(app.username));
      const password = client.escapeLiteral(decodeURIComponent(app.password));
      const found = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [
        decodeURIComponent(app.username),
      ]);
      await client.query(
        `${found.rowCount ? 'ALTER' : 'CREATE'} ROLE ${role} LOGIN PASSWORD ${password}`,
      );
      await client.query(`GRANT fanours_app TO ${role}`);
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
  await seed(ownerUrl);
  // Données fictives : jamais hors du poste local (les tests E2E partent d'un catalogue vide).
  if (process.env['APP_ENV'] === 'local') await seedDemoCatalog(ownerUrl);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : 'échec'}\n`);
  process.exitCode = 1;
});
