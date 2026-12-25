// Usage : pnpm auth:mfa-token <adresse e-mail>
import { createDb, createPool } from '../src/client.js';
import { issueMfaEnrollmentToken, MFA_ENROLLMENT_TTL_MS } from '../src/enrollment.js';

const databaseUrl = process.env['DATABASE_MIGRATION_URL'];
const email = process.argv[2];

async function main(): Promise<void> {
  if (!databaseUrl || !email) {
    throw new Error('Usage : DATABASE_MIGRATION_URL requis, puis mfa-token <adresse e-mail>.');
  }
  const pool = createPool(databaseUrl);
  try {
    const token = await issueMfaEnrollmentToken(createDb(pool), email);
    process.stdout.write(
      `Jeton d'enrolement, affiche une seule fois, valable ${MFA_ENROLLMENT_TTL_MS / 60_000} minutes :\n${token}\n`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : 'echec'}\n`);
  process.exitCode = 1;
});
