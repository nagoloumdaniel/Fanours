// Poste local seulement : donne des rôles d'équipe à un compte déjà vérifié, puis remet le
// jeton d'enrôlement du second facteur.
// Usage : pnpm admin:local <adresse e-mail> <rôle> [rôle...]
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { ROLES } from '@fanours/domain';
import { createDb, createPool } from '../src/client.js';
import { isLocalDatabaseUrl } from '../src/demo-seed.js';
import { issueMfaEnrollmentToken, MFA_ENROLLMENT_TTL_MS } from '../src/enrollment.js';
import { mfaMethod, user, userRole } from '../src/schema.js';

const databaseUrl = process.env['DATABASE_MIGRATION_URL'];
const [email, ...roles] = process.argv.slice(2);

async function main(): Promise<void> {
  if (process.env['APP_ENV'] !== 'local' || !isLocalDatabaseUrl(databaseUrl)) {
    throw new Error('admin:local exige APP_ENV=local et une base sur localhost.');
  }
  const known: readonly string[] = ROLES;
  if (!email || roles.length === 0 || roles.some((role) => !known.includes(role))) {
    throw new Error(`Usage : admin:local <adresse e-mail> <rôle...>\nRôles : ${ROLES.join(', ')}`);
  }
  const pool = createPool(databaseUrl!);
  try {
    const db = createDb(pool);
    const [account] = await db
      .select({ id: user.id, status: user.status, verifiedAt: user.emailVerifiedAt })
      .from(user)
      .where(and(eq(user.emailNormalized, email.trim().toLowerCase()), isNull(user.deletedAt)));
    if (account?.status !== 'active' || account.verifiedAt === null) {
      throw new Error('Créez d’abord ce compte sur le site et vérifiez son adresse.');
    }
    await db
      .insert(userRole)
      .values(roles.map((roleCode) => ({ userId: account.id, roleCode, isBootstrap: true })))
      .onConflictDoNothing();
    process.stdout.write(`Rôles attribués : ${roles.join(', ')}\n`);
    const [enrolled] = await db
      .select({ id: mfaMethod.id })
      .from(mfaMethod)
      .where(
        and(
          eq(mfaMethod.userId, account.id),
          isNotNull(mfaMethod.confirmedAt),
          isNull(mfaMethod.revokedAt),
        ),
      );
    if (enrolled) {
      process.stdout.write('Second facteur déjà actif : reconnectez-vous.\n');
      return;
    }
    const token = await issueMfaEnrollmentToken(db, email);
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
