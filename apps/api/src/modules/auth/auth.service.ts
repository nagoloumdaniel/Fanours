import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, isNull, lt, sql } from 'drizzle-orm';
import {
  authIdentity,
  authToken,
  hashToken,
  newOpaqueToken,
  session,
  user,
  type Transaction,
} from '@fanours/db';
import { writeAudit } from '../../common/audit.js';
import { hmac, newNumericCode, safeEqual } from '../../common/crypto.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import type { Client } from '../../common/http.js';
import { composeMail, type MailKind } from '../../common/mailer.js';
import { hashPassword, verifyPassword } from '../../common/password.js';
import {
  accountDelay,
  RATE_LIMITS,
  rateLimit,
  rememberSource,
  type RateRule,
} from '../../common/rate-limit.js';
import type { SignUpInput, VerifyEmailInput } from './contracts.js';
import { createSession, revokeSessions, type NewSession, type SessionContext } from './sessions.js';

const MAIL_COOLDOWN_SECONDS = 5 * 60;

type Purpose = 'email_verification' | 'password_reset';

const TTL_MS: Record<Purpose, number> = {
  email_verification: 24 * 60 * 60 * 1000,
  password_reset: 30 * 60 * 1000,
};

@Injectable()
export class AuthService {
  constructor(@Inject(DEPS) private readonly deps: AppDeps) {}

  /** Réponse identique que l'adresse soit libre ou non. */
  async signUp(input: SignUpInput, client: Client): Promise<void> {
    await this.limitEmail('signup', input.email, client, RATE_LIMITS.signup);
    const passwordHash = await hashPassword(input.password);

    const mail = await this.deps.db.transaction(async (tx) => {
      const existing = await this.findByEmail(tx, input.email);
      if (existing?.emailVerifiedAt) {
        return { kind: 'account_exists' as const, locale: existing.locale, secrets: {} };
      }
      let userId = existing?.id;
      // Compte non vérifié : nouveau jeton, mais le mot de passe ne change pas.
      // Sinon un tiers choisirait celui que la victime va activer.
      const locale = existing?.locale ?? input.locale;
      if (userId === undefined) {
        const [created] = await tx
          .insert(user)
          .values({
            email: input.email,
            emailNormalized: input.email,
            passwordHash,
            displayName: input.displayName ?? null,
            locale: input.locale,
          })
          .onConflictDoNothing()
          .returning({ id: user.id });
        // Inscription simultanée : l'autre requête envoie l'e-mail.
        if (created === undefined) return null;
        userId = created.id;
        await tx
          .insert(authIdentity)
          .values({ userId, provider: 'password', providerSubject: userId });
      }
      const secrets = await this.issueToken(tx, userId, 'email_verification');
      await writeAudit(tx, this.event('user.registered', userId, client));
      return { kind: 'email_verification' as const, locale, secrets };
    });

    if (mail) this.send(mail.kind, input.email, mail.locale, mail.secrets);
  }

  async resendVerification(email: string, client: Client): Promise<void> {
    await this.limitRequester('resend', email, client, RATE_LIMITS.signup);
    const account = await this.findByEmail(this.deps.db, email);
    if (!account || account.emailVerifiedAt || account.status !== 'active') return;
    if (!(await this.mayMail('resend', email))) return;
    const secrets = await this.deps.db.transaction((tx) =>
      this.issueToken(tx, account.id, 'email_verification'),
    );
    this.send('email_verification', account.email, account.locale, secrets);
  }

  async verifyEmail(input: VerifyEmailInput, client: Client): Promise<void> {
    await rateLimit(this.deps.redis, `verify-ip:${client.ipHash}`, RATE_LIMITS.verify);
    const userId =
      'token' in input
        ? await this.verifyByToken(input.token, input.password)
        : await this.verifyByCode(input.email, input.code, input.password);
    await this.deps.db
      .update(user)
      .set({ emailVerifiedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(user.id, userId), isNull(user.emailVerifiedAt)));
    await writeAudit(this.deps.db, this.event('user.email_verified', userId, client));
  }

  async signIn(email: string, password: string, client: Client): Promise<NewSession> {
    const { redis, db } = this.deps;
    await rateLimit(redis, `login-ip:${client.ipHash}`, RATE_LIMITS.loginIp);
    await rateLimit(redis, `login:${client.ipHash}:${this.keyOf(email)}`, RATE_LIMITS.login);

    const counted = await accountDelay(redis, this.keyOf(email), client.ipHash);

    const account = await this.findByEmail(db, email);
    const valid = await verifyPassword(account?.passwordHash ?? null, password);
    // Non vérifié ou suspendu : même réponse qu'un mauvais mot de passe, sinon
    // « inscription puis connexion » révèle qu'une adresse était déjà prise.
    if (!account || !valid || account.status !== 'active' || !account.emailVerifiedAt) {
      await writeAudit(db, {
        ...this.event('auth.signin', account?.id, client),
        objectId: account?.id ?? this.keyOf(email),
        result: 'failure',
      });
      throw new ApiError('invalid_credentials');
    }
    await rememberSource(redis, this.keyOf(email), client.ipHash, counted);
    const created = await createSession(db, account.id, client);
    await writeAudit(db, this.event('auth.signin', account.id, client));
    return created;
  }

  async signOut(auth: SessionContext, client: Client): Promise<void> {
    await revokeSessions(this.deps.db, auth.userId, 'signout', { only: auth.sessionId });
    await writeAudit(this.deps.db, this.event('auth.signout', auth.userId, client));
  }

  async listSessions(auth: SessionContext) {
    const rows = await this.deps.db
      .select()
      .from(session)
      .where(and(eq(session.userId, auth.userId), isNull(session.revokedAt)))
      .orderBy(desc(session.lastSeenAt));
    return rows
      .filter((row) => row.absoluteExpiresAt.getTime() > Date.now())
      .map((row) => ({
        id: row.id,
        createdAt: row.createdAt.toISOString(),
        lastSeenAt: row.lastSeenAt.toISOString(),
        userAgent: row.userAgent,
        current: row.id === auth.sessionId,
      }));
  }

  async revokeSession(auth: SessionContext, id: string, client: Client): Promise<void> {
    const count = await revokeSessions(this.deps.db, auth.userId, 'user', { only: id });
    if (count === 0) throw new ApiError('not_found');
    await writeAudit(this.deps.db, this.event('session.revoked', auth.userId, client));
  }

  async revokeOtherSessions(auth: SessionContext, client: Client): Promise<void> {
    await revokeSessions(this.deps.db, auth.userId, 'user', { except: auth.sessionId });
    await writeAudit(this.deps.db, this.event('session.revoked', auth.userId, client));
  }

  async forgotPassword(email: string, client: Client): Promise<void> {
    await this.limitRequester('reset', email, client, RATE_LIMITS.reset);
    const account = await this.findByEmail(this.deps.db, email);
    if (!account || account.status !== 'active') return;
    if (!(await this.mayMail('reset', email))) return;
    const secrets = await this.deps.db.transaction(async (tx) => {
      const issued = await this.issueToken(tx, account.id, 'password_reset');
      await writeAudit(tx, this.event('password.reset_requested', account.id, client));
      return issued;
    });
    this.send('password_reset', account.email, account.locale, secrets);
  }

  /** N'ouvre pas de session et ne désactive pas le second facteur. */
  async resetPassword(token: string, password: string, client: Client): Promise<void> {
    await rateLimit(this.deps.redis, `verify-ip:${client.ipHash}`, RATE_LIMITS.verify);
    const passwordHash = await hashPassword(password);
    const account = await this.deps.db.transaction(async (tx) => {
      const userId = await this.consumeToken(tx, token, 'password_reset');
      if (userId === null) return null;
      const [updated] = await tx
        .update(user)
        .set({
          passwordHash,
          // Recevoir le lien prouve la maîtrise de l'adresse.
          emailVerifiedAt: sql`COALESCE(${user.emailVerifiedAt}, now())`,
          updatedAt: new Date(),
        })
        .where(and(eq(user.id, userId), eq(user.status, 'active')))
        .returning({ email: user.email, locale: user.locale });
      if (!updated) return null;
      await revokeSessions(tx, userId, 'password_reset');
      // Les liens de vérification encore en circulation ne servent plus.
      await tx
        .update(authToken)
        .set({ consumedAt: new Date() })
        .where(and(eq(authToken.userId, userId), isNull(authToken.consumedAt)));
      await writeAudit(tx, this.event('password.reset', userId, client));
      return updated;
    });
    if (!account) throw new ApiError('invalid_token');
    // Sortie de secours d'un titulaire ralenti depuis une nouvelle adresse.
    await rememberSource(this.deps.redis, this.keyOf(account.email.toLowerCase()), client.ipHash);
    this.send('password_changed', account.email, account.locale);
  }

  async changePassword(
    auth: SessionContext,
    currentPassword: string,
    newPassword: string,
    client: Client,
  ): Promise<NewSession> {
    await this.assertPassword(auth.userId, currentPassword);
    const passwordHash = await hashPassword(newPassword);
    const created = await this.deps.db.transaction(async (tx) => {
      await tx
        .update(user)
        .set({ passwordHash, updatedAt: new Date() })
        .where(eq(user.id, auth.userId));
      await revokeSessions(tx, auth.userId, 'password_changed');
      const next = await createSession(tx, auth.userId, client, { mfaVerified: auth.mfaEnabled });
      await writeAudit(tx, this.event('password.changed', auth.userId, client));
      return next;
    });
    this.send('password_changed', auth.email, auth.locale);
    return created;
  }

  /** Ré-authentification d'une session ouverte, limitée comme la connexion. */
  async assertPassword(userId: string, password: string): Promise<void> {
    await rateLimit(this.deps.redis, `reauth:${userId}`, RATE_LIMITS.login);
    const [account] = await this.deps.db
      .select({ passwordHash: user.passwordHash })
      .from(user)
      .where(eq(user.id, userId));
    if (!(await verifyPassword(account?.passwordHash ?? null, password))) {
      throw new ApiError('invalid_credentials');
    }
  }

  private keyOf(email: string): string {
    return hmac(this.deps.config.logHashKey, email);
  }

  private async limitEmail(scope: string, email: string, client: Client, rule: RateRule) {
    await rateLimit(this.deps.redis, `${scope}-ip:${client.ipHash}`, RATE_LIMITS.emailIp);
    await rateLimit(this.deps.redis, `${scope}:${this.keyOf(email)}`, rule);
  }

  /**
   * Limite par couple adresse et source : un tiers qui l'épuise ne bloque pas
   * le titulaire. La boîte visée est protégée par `mayMail`.
   */
  private async limitRequester(scope: string, email: string, client: Client, rule: RateRule) {
    await rateLimit(this.deps.redis, `${scope}-ip:${client.ipHash}`, RATE_LIMITS.emailIp);
    await rateLimit(this.deps.redis, `${scope}:${this.keyOf(email)}:${client.ipHash}`, rule);
  }

  /** Au plus un e-mail par adresse et par usage toutes les cinq minutes, sans erreur. */
  private async mayMail(scope: string, email: string): Promise<boolean> {
    const key = `mailed:${scope}:${this.keyOf(email)}`;
    return (await this.deps.redis.set(key, '1', 'EX', MAIL_COOLDOWN_SECONDS, 'NX')) !== null;
  }

  private async findByEmail(db: AppDeps['db'] | Transaction, email: string) {
    const [account] = await db
      .select()
      .from(user)
      .where(and(eq(user.emailNormalized, email), isNull(user.deletedAt)));
    return account;
  }

  /** Un seul jeton valide par usage : les précédents sont consommés. */
  private async issueToken(tx: Transaction, userId: string, purpose: Purpose) {
    await tx
      .update(authToken)
      .set({ consumedAt: new Date() })
      .where(
        and(
          eq(authToken.userId, userId),
          eq(authToken.purpose, purpose),
          isNull(authToken.consumedAt),
        ),
      );
    const token = newOpaqueToken();
    const code = purpose === 'email_verification' ? newNumericCode() : undefined;
    await tx.insert(authToken).values({
      userId,
      purpose,
      tokenHash: hashToken(token),
      codeHash: code === undefined ? null : this.codeHash(code),
      expiresAt: new Date(Date.now() + TTL_MS[purpose]),
    });
    return code === undefined ? { token } : { token, code };
  }

  private codeHash(code: string): string {
    return hmac(this.deps.config.sessionSecret, `code:${code}`);
  }

  /** Consommation atomique : un seul appel concurrent obtient le compte. */
  private async consumeToken(
    db: AppDeps['db'] | Transaction,
    token: string,
    purpose: Purpose,
  ): Promise<string | null> {
    const [row] = await db
      .update(authToken)
      .set({ consumedAt: new Date() })
      .where(this.usable(token, purpose))
      .returning({ userId: authToken.userId });
    return row?.userId ?? null;
  }

  private async verifyByToken(token: string, password: string): Promise<string> {
    const [row] = await this.deps.db
      .select({ userId: user.id, passwordHash: user.passwordHash })
      .from(authToken)
      .innerJoin(user, eq(user.id, authToken.userId))
      .where(this.usable(token, 'email_verification'));
    if (!row) throw new ApiError('invalid_token');
    await rateLimit(this.deps.redis, `verify-password:${row.userId}`, RATE_LIMITS.login);
    // Le jeton n'est consommé qu'avec le bon mot de passe.
    if (!(await verifyPassword(row.passwordHash, password))) {
      throw new ApiError('invalid_credentials');
    }
    const userId = await this.consumeToken(this.deps.db, token, 'email_verification');
    if (userId === null) throw new ApiError('invalid_token');
    return userId;
  }

  private async verifyByCode(email: string, code: string, password: string): Promise<string> {
    const account = await this.findByEmail(this.deps.db, email);
    if (!account) throw new ApiError('invalid_token');
    // L'essai est compté avant la comparaison : pas de course au sixième essai.
    const [row] = await this.deps.db
      .update(authToken)
      .set({ attempts: sql`${authToken.attempts} + 1` })
      .where(
        and(
          eq(authToken.userId, account.id),
          eq(authToken.purpose, 'email_verification'),
          isNull(authToken.consumedAt),
          lt(authToken.attempts, 5),
          sql`${authToken.expiresAt} > now()`,
        ),
      )
      .returning({ id: authToken.id, codeHash: authToken.codeHash });
    if (!row?.codeHash || !safeEqual(row.codeHash, this.codeHash(code))) {
      throw new ApiError('invalid_token');
    }
    if (!(await verifyPassword(account.passwordHash, password))) {
      throw new ApiError('invalid_credentials');
    }
    const consumed = await this.deps.db
      .update(authToken)
      .set({ consumedAt: new Date() })
      .where(and(eq(authToken.id, row.id), isNull(authToken.consumedAt)))
      .returning({ id: authToken.id });
    if (consumed.length === 0) throw new ApiError('invalid_token');
    return account.id;
  }

  private usable(token: string, purpose: Purpose) {
    return and(
      eq(authToken.tokenHash, hashToken(token)),
      eq(authToken.purpose, purpose),
      isNull(authToken.consumedAt),
      sql`${authToken.expiresAt} > now()`,
    );
  }

  private event(action: string, userId: string | undefined, client: Client) {
    return {
      action,
      objectType: 'user',
      objectId: userId ?? 'unknown',
      actorId: userId,
      ipHash: client.ipHash,
      correlationId: client.correlationId,
    };
  }

  /** Alerte de sécurité à l'adresse du compte : elle ne se coupe pas. */
  async warn(userId: string, kind: 'mfa_changed'): Promise<void> {
    const [found] = await this.deps.db
      .select({ email: user.email, locale: user.locale })
      .from(user)
      .where(eq(user.id, userId));
    if (found) this.send(kind, found.email, found.locale);
  }

  /** Sans attente : l'envoi ne doit pas révéler par sa durée qu'un compte existe. */
  private send(
    kind: MailKind,
    to: string,
    locale: string,
    secrets: { token?: string; code?: string } = {},
  ): void {
    const message = composeMail(kind, to, locale, this.deps.config.appBaseUrl, secrets);
    void this.deps.mailer.send(message).catch((error: unknown) => {
      // Le nom seul : il porte le statut, jamais l'adresse.
      const name = error instanceof Error ? error.name : 'unknown';
      this.deps.logger.error({ event: 'mail.failed', kind, error: name }, 'envoi impossible');
    });
  }
}
