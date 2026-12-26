import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gt, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import {
  authToken,
  hashToken,
  MFA_ENROLLMENT_TTL_MS,
  mfaMethod,
  recoveryCode,
  type Transaction,
} from '@fanours/db';
import { requiresMfa } from '@fanours/domain';
import { writeAudit } from '../../common/audit.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { decryptSecret, encryptSecret, KEY_VERSION } from '../../common/envelope.js';
import { ApiError } from '../../common/errors.js';
import type { Client } from '../../common/http.js';
import { hashPassword, verifyPassword } from '../../common/password.js';
import { RATE_LIMITS, rateLimit } from '../../common/rate-limit.js';
import {
  generateRecoveryCodes,
  generateTotpSecret,
  matchTotp,
  normalizeRecoveryCode,
  otpauthUrl,
} from '../../common/totp.js';
import { AuthService } from '../auth/auth.service.js';
import {
  createSession,
  revokeSessions,
  type NewSession,
  type SessionContext,
} from '../auth/sessions.js';

@Injectable()
export class MfaService {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  /** Seul moment où le secret sort du serveur. */
  async startEnrollment(context: SessionContext, password: string, token?: string) {
    // Remplacer un second facteur actif passe par sa désactivation.
    if (context.mfaEnabled) throw new ApiError('conflict');
    await this.auth.assertPassword(context.userId, password);
    const secret = generateTotpSecret();
    // Même instant pour le jeton consommé et la méthode : la confirmation les relie.
    const now = new Date();
    await this.deps.db.transaction(async (tx) => {
      if (context.roles.length > 0) await this.consumeEnrollmentToken(tx, context, token, now);
      await this.revokeMethods(tx, context.userId);
      await tx.insert(mfaMethod).values({
        userId: context.userId,
        secretCiphertext: encryptSecret(this.deps.config.mfaEncryptionKey, secret, context.userId),
        secretKeyVersion: KEY_VERSION,
        createdAt: now,
      });
    });
    return { secret, otpauthUrl: otpauthUrl(secret, context.email) };
  }

  async confirmEnrollment(context: SessionContext, code: string, client: Client) {
    await this.limit(context);
    const codes = generateRecoveryCodes();
    const hashes: string[] = [];
    // En série : dix Argon2 en parallèle réserveraient 640 Mio.
    for (const value of codes) hashes.push(await hashPassword(normalizeRecoveryCode(value)));

    const session = await this.deps.db.transaction(async (tx) => {
      // Un secret créé avant le rôle, au mot de passe seul, ne se confirme pas.
      if (context.roles.length > 0 && !(await this.startedWithToken(tx, context.userId))) {
        return null;
      }
      if (!(await this.useTotp(tx, context.userId, code, false))) return null;
      await tx.delete(recoveryCode).where(eq(recoveryCode.userId, context.userId));
      await tx
        .insert(recoveryCode)
        .values(hashes.map((codeHash) => ({ userId: context.userId, codeHash })));
      await revokeSessions(tx, context.userId, 'mfa_enabled');
      const next = await createSession(tx, context.userId, client, { mfaVerified: true });
      await writeAudit(tx, this.event('mfa.enabled', context, client));
      return next;
    });
    if (!session) throw new ApiError('invalid_token');
    await this.auth.warn(context.userId, 'mfa_changed');
    return { session, recoveryCodes: codes };
  }

  /** Second facteur de la connexion : l'identifiant de session tourne. */
  async challenge(context: SessionContext, code: string, client: Client): Promise<NewSession> {
    this.assertPending(context);
    return this.verifyAndRotate(context, code, client, 'mfa.verified', {});
  }

  async elevate(context: SessionContext, code: string, client: Client): Promise<NewSession> {
    if (!context.mfaEnabled) throw new ApiError('mfa_required');
    return this.verifyAndRotate(context, code, client, 'mfa.elevated', { elevated: true });
  }

  async recover(context: SessionContext, code: string, client: Client): Promise<NewSession> {
    this.assertPending(context);
    await this.limit(context);
    const candidate = normalizeRecoveryCode(code);
    const unused = await this.deps.db
      .select()
      .from(recoveryCode)
      .where(and(eq(recoveryCode.userId, context.userId), isNull(recoveryCode.usedAt)));

    let found: string | undefined;
    for (const row of unused) {
      if (await verifyPassword(row.codeHash, candidate)) {
        found = row.id;
        break;
      }
    }

    const session = await this.deps.db.transaction(async (tx) => {
      if (found === undefined) return null;
      // Usage unique, même sous requêtes concurrentes.
      const used = await tx
        .update(recoveryCode)
        .set({ usedAt: new Date() })
        .where(and(eq(recoveryCode.id, found), isNull(recoveryCode.usedAt)))
        .returning({ id: recoveryCode.id });
      if (used.length === 0) return null;
      await revokeSessions(tx, context.userId, 'recovery_code');
      const next = await createSession(tx, context.userId, client, { mfaVerified: true });
      await writeAudit(tx, this.event('mfa.recovery_used', context, client));
      return next;
    });
    if (!session) return this.fail(context, client);
    await this.auth.warn(context.userId, 'mfa_changed');
    return session;
  }

  async disable(
    context: SessionContext,
    password: string,
    code: string,
    client: Client,
  ): Promise<void> {
    if (requiresMfa(context.roles)) throw new ApiError('forbidden');
    await this.auth.assertPassword(context.userId, password);
    await this.limit(context);
    const done = await this.deps.db.transaction(async (tx) => {
      if (!(await this.useTotp(tx, context.userId, code, true))) return false;
      await this.revokeMethods(tx, context.userId);
      await tx.delete(recoveryCode).where(eq(recoveryCode.userId, context.userId));
      await revokeSessions(tx, context.userId, 'mfa_disabled', { except: context.sessionId });
      await writeAudit(tx, this.event('mfa.disabled', context, client));
      return true;
    });
    if (!done) await this.fail(context, client);
    await this.auth.warn(context.userId, 'mfa_changed');
  }

  private async verifyAndRotate(
    context: SessionContext,
    code: string,
    client: Client,
    action: string,
    options: { elevated?: boolean },
  ): Promise<NewSession> {
    await this.limit(context);
    const session = await this.deps.db.transaction(async (tx) => {
      if (!(await this.useTotp(tx, context.userId, code, true))) return null;
      await revokeSessions(tx, context.userId, 'rotation', { only: context.sessionId });
      const next = await createSession(tx, context.userId, client, {
        ...options,
        mfaVerified: true,
      });
      await writeAudit(tx, this.event(action, context, client));
      return next;
    });
    if (!session) return this.fail(context, client);
    return session;
  }

  private async consumeEnrollmentToken(
    tx: Transaction,
    context: SessionContext,
    token: string | undefined,
    now: Date,
  ): Promise<void> {
    if (token === undefined) throw new ApiError('invalid_token');
    const used = await tx
      .update(authToken)
      .set({ consumedAt: now })
      .where(
        and(
          eq(authToken.tokenHash, hashToken(token)),
          eq(authToken.userId, context.userId),
          eq(authToken.purpose, 'mfa_enrollment'),
          isNull(authToken.consumedAt),
          sql`${authToken.expiresAt} > now()`,
        ),
      )
      .returning({ id: authToken.id });
    if (used.length === 0) throw new ApiError('invalid_token');
  }

  private async startedWithToken(tx: Transaction, userId: string): Promise<boolean> {
    const rows = await tx
      .select({ id: mfaMethod.id })
      .from(mfaMethod)
      .innerJoin(
        authToken,
        and(
          eq(authToken.userId, mfaMethod.userId),
          eq(authToken.consumedAt, mfaMethod.createdAt),
          eq(authToken.purpose, 'mfa_enrollment'),
        ),
      )
      .where(
        and(
          eq(mfaMethod.userId, userId),
          isNull(mfaMethod.revokedAt),
          gt(mfaMethod.createdAt, new Date(Date.now() - MFA_ENROLLMENT_TTL_MS)),
        ),
      );
    return rows.length > 0;
  }

  /** Vérifie le code et consomme son compteur dans la même transaction. */
  private async useTotp(
    tx: Transaction,
    userId: string,
    code: string,
    confirmed: boolean,
  ): Promise<boolean> {
    const [method] = await tx
      .select()
      .from(mfaMethod)
      .where(
        and(
          eq(mfaMethod.userId, userId),
          isNull(mfaMethod.revokedAt),
          confirmed ? isNotNull(mfaMethod.confirmedAt) : isNull(mfaMethod.confirmedAt),
        ),
      );
    if (!method) return false;
    const secret = decryptSecret(
      this.deps.config.mfaEncryptionKey,
      method.secretCiphertext,
      userId,
    );
    const counter = matchTotp(secret, code);
    if (counter === null) return false;
    const updated = await tx
      .update(mfaMethod)
      .set({ lastCounter: counter, ...(confirmed ? {} : { confirmedAt: new Date() }) })
      .where(and(eq(mfaMethod.id, method.id), lt(mfaMethod.lastCounter, counter)))
      .returning({ id: mfaMethod.id });
    return updated.length === 1;
  }

  private async revokeMethods(tx: Transaction, userId: string): Promise<void> {
    await tx
      .update(mfaMethod)
      .set({ revokedAt: new Date() })
      .where(and(eq(mfaMethod.userId, userId), isNull(mfaMethod.revokedAt)));
  }

  private assertPending(context: SessionContext): void {
    if (context.state !== 'mfa_required') throw new ApiError('conflict');
  }

  private limit(context: SessionContext): Promise<void> {
    return rateLimit(this.deps.redis, `mfa:${context.userId}`, RATE_LIMITS.mfa);
  }

  private async fail(context: SessionContext, client: Client): Promise<never> {
    await writeAudit(this.deps.db, {
      ...this.event('mfa.challenge_failed', context, client),
      result: 'failure',
    });
    throw new ApiError('invalid_token');
  }

  private event(action: string, context: SessionContext, client: Client) {
    return {
      action,
      objectType: 'user',
      objectId: context.userId,
      actorId: context.userId,
      ipHash: client.ipHash,
      correlationId: client.correlationId,
    };
  }
}
