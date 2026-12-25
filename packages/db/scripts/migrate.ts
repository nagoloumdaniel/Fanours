import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { migrate } from '../src/migrate-core.js';

async function main(): Promise<void> {
  const databaseUrl = process.env['DATABASE_MIGRATION_URL'];
  if (databaseUrl === undefined || databaseUrl.length === 0) {
    throw new Error('DATABASE_MIGRATION_URL est requis pour appliquer les migrations.');
  }
  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  try {
    const results = await migrate({
      directory: fileURLToPath(new URL('../migrations', import.meta.url)),
      client: pool,
      logger: {
        info: (message) => process.stdout.write(`${message}\n`),
        error: (message) => process.stderr.write(`${message}\n`),
      },
    });
    const applied = results.filter((result) => result.status === 'applied').length;
    process.stdout.write(
      `Migrations terminees : ${applied} appliquee(s), ${results.length - applied} ignoree(s).\n`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? String(error.stack) : String(error)}\n`);
  process.exitCode = 1;
});
