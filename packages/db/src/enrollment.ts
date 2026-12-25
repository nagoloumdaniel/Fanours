import { and, eq, isNull } from 'drizzle-orm';
import { hashToken, newOpaqueToken, withTransaction, type Database } from './client.js';
import { auditLog, authToken, user, userRole } from './schema.js';

export const MFA_ENROLLMENT_TTL_MS = 15 * 60 * 1000;

/**
 * Jeton à remettre hors bande au titulaire d'un rôle : sans lui, le mot de passe
 * seul ne permet pas d'enrôler un second facteur. Un nouveau jeton annule le
 * précédent.
 */
export async function issueMfaEnrollmentToken(db: Database, email: string): Promise<string> {
  return withTransaction(db, async (tx) => {
    const [account] = await tx
      .select({ id: user.id, status: user.status, verifiedAt: user.emailVerifiedAt })
      .from(user)
      .where(and(eq(user.emailNormalized, email.trim().toLowerCase()), isNull(user.deletedAt)));
    if (account?.status !== 'active' || account.verifiedAt === null) {
      throw new Error('Aucun compte actif et vérifié pour cette adresse.');
    }
    const roles = await tx.select().from(userRole).where(eq(userRole.userId, account.id)).limit(1);
    if (roles.length === 0) throw new Error('Ce compte n’a aucun rôle.');

    const mine = and(eq(authToken.userId, account.id), eq(authToken.purpose, 'mfa_enrollment'));
    await tx
      .update(authToken)
      .set({ consumedAt: new Date() })
      .where(and(mine, isNull(authToken.consumedAt)));
    const token = newOpaqueToken();
    await tx.insert(authToken).values({
      userId: account.id,
      purpose: 'mfa_enrollment',
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + MFA_ENROLLMENT_TTL_MS),
    });
    await tx.insert(auditLog).values({
      action: 'mfa.enrollment_token_issued',
      objectType: 'user',
      objectId: account.id,
      result: 'success',
      correlationId: 'cli',
    });
    return token;
  });
}
