import { and, eq, isNotNull, isNull, ne } from 'drizzle-orm';
import {
  hashToken,
  mfaMethod,
  newOpaqueToken,
  session,
  user,
  userRole,
  type Database,
  type Transaction,
} from '@fanours/db';
import {
  isSessionExpired,
  requiresMfa,
  sessionPolicy,
  type Role,
  type SessionProfile,
} from '@fanours/domain';
import { ApiError } from '../../common/errors.js';
import type { Client } from '../../common/http.js';

/** Une session en attente du second facteur ne vit que 10 minutes. */
const PENDING_MS = 10 * 60 * 1000;
const TOUCH_MS = 60 * 1000;

export type SessionState = 'authenticated' | 'mfa_required' | 'mfa_enrollment_required';

export interface SessionContext {
  readonly sessionId: string;
  readonly tokenHash: string;
  readonly userId: string;
  readonly email: string;
  readonly displayName: string | null;
  readonly locale: string;
  readonly emailVerified: boolean;
  readonly roles: readonly Role[];
  readonly mfaEnabled: boolean;
  readonly state: SessionState;
  readonly mfaVerifiedAt: Date | null;
  readonly elevatedAt: Date | null;
  readonly absoluteExpiresAt: Date;
}

export interface NewSession {
  readonly token: string;
  readonly tokenHash: string;
  readonly state: SessionState;
  readonly maxAgeMs: number;
}

export async function rolesOf(db: Database | Transaction, userId: string): Promise<Role[]> {
  const rows = await db
    .select({ role: userRole.roleCode })
    .from(userRole)
    .where(eq(userRole.userId, userId));
  return rows.map((row) => row.role as Role);
}

export async function hasMfa(db: Database | Transaction, userId: string): Promise<boolean> {
  const rows = await db
    .select({ id: mfaMethod.id })
    .from(mfaMethod)
    .where(
      and(
        eq(mfaMethod.userId, userId),
        isNotNull(mfaMethod.confirmedAt),
        isNull(mfaMethod.revokedAt),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

function stateOf(mfaEnabled: boolean, verified: boolean, roles: readonly Role[]): SessionState {
  if (mfaEnabled) return verified ? 'authenticated' : 'mfa_required';
  return requiresMfa(roles) ? 'mfa_enrollment_required' : 'authenticated';
}

/** Tout compte doté d'un rôle suit la politique back-office, plus courte. */
function profileFor(roles: readonly Role[]): SessionProfile {
  return roles.length > 0 ? 'admin' : 'client';
}

export async function createSession(
  db: Database | Transaction,
  userId: string,
  client: Client,
  options: { mfaVerified?: boolean; elevated?: boolean } = {},
): Promise<NewSession> {
  const roles = await rolesOf(db, userId);
  const state = stateOf(await hasMfa(db, userId), options.mfaVerified ?? false, roles);
  const profile = profileFor(roles);
  const maxAgeMs = state === 'authenticated' ? sessionPolicy(profile).absoluteMs : PENDING_MS;
  const token = newOpaqueToken();
  const now = Date.now();
  await db.insert(session).values({
    userId,
    tokenHash: hashToken(token),
    profile,
    ipHash: client.ipHash,
    userAgent: client.userAgent,
    createdAt: new Date(now),
    lastSeenAt: new Date(now),
    absoluteExpiresAt: new Date(now + maxAgeMs),
    mfaVerifiedAt: options.mfaVerified ? new Date(now) : null,
    elevatedAt: options.elevated ? new Date(now) : null,
  });
  return { token, tokenHash: hashToken(token), state, maxAgeMs };
}

export async function resolveSession(db: Database, token: string): Promise<SessionContext> {
  const tokenHash = hashToken(token);
  const [row] = await db
    .select({ session, user })
    .from(session)
    .innerJoin(user, eq(user.id, session.userId))
    .where(eq(session.tokenHash, tokenHash));
  if (!row || row.session.revokedAt !== null || row.user.status !== 'active') {
    throw new ApiError('unauthenticated');
  }

  const roles = await rolesOf(db, row.user.id);
  // Un rôle accordé après l'ouverture de la session la raccourcit aussitôt.
  const policy = sessionPolicy(
    roles.length > 0 ? 'admin' : (row.session.profile as SessionProfile),
  );
  const createdAt = row.session.createdAt.getTime();
  const lastSeenAt = row.session.lastSeenAt.getTime();
  const now = Date.now();
  const expired = isSessionExpired(
    {
      createdAt,
      lastSeenAt,
      absoluteExpiresAt: Math.min(
        row.session.absoluteExpiresAt.getTime(),
        createdAt + policy.absoluteMs,
      ),
    },
    policy,
    now,
  );
  if (expired) throw new ApiError('session_expired');
  if (now - lastSeenAt > TOUCH_MS) {
    await db
      .update(session)
      .set({ lastSeenAt: new Date(now) })
      .where(eq(session.id, row.session.id));
  }

  const mfaEnabled = await hasMfa(db, row.user.id);
  return {
    sessionId: row.session.id,
    tokenHash,
    userId: row.user.id,
    email: row.user.email,
    displayName: row.user.displayName,
    locale: row.user.locale,
    emailVerified: row.user.emailVerifiedAt !== null,
    roles,
    mfaEnabled,
    state: stateOf(mfaEnabled, row.session.mfaVerifiedAt !== null, roles),
    mfaVerifiedAt: row.session.mfaVerifiedAt,
    elevatedAt: row.session.elevatedAt,
    absoluteExpiresAt: row.session.absoluteExpiresAt,
  };
}

/** Toujours filtré par propriétaire : un identifiant d'autrui ne révoque rien. */
export async function revokeSessions(
  db: Database | Transaction,
  userId: string,
  reason: string,
  filter: { only?: string; except?: string } = {},
): Promise<number> {
  const revoked = await db
    .update(session)
    .set({ revokedAt: new Date(), revokedReason: reason })
    .where(
      and(
        eq(session.userId, userId),
        isNull(session.revokedAt),
        filter.only === undefined ? undefined : eq(session.id, filter.only),
        filter.except === undefined ? undefined : ne(session.id, filter.except),
      ),
    )
    .returning({ id: session.id });
  return revoked.length;
}
