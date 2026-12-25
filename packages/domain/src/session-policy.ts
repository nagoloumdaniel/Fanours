export type SessionProfile = 'client' | 'admin' | 'b2b_pending' | 'sensitive_elevation';

export interface SessionPolicy {
  readonly inactiveMs: number;
  readonly absoluteMs: number;
}

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

const POLICIES: Record<SessionProfile, SessionPolicy> = {
  client: { inactiveMs: 30 * MINUTE, absoluteMs: 12 * HOUR },
  admin: { inactiveMs: 15 * MINUTE, absoluteMs: 8 * HOUR },
  b2b_pending: { inactiveMs: 60 * MINUTE, absoluteMs: 12 * HOUR },
  sensitive_elevation: { inactiveMs: 15 * MINUTE, absoluteMs: 30 * MINUTE },
};

export function sessionPolicy(profile: SessionProfile): SessionPolicy {
  return POLICIES[profile];
}

export interface SessionState {
  readonly createdAt: number;
  readonly lastSeenAt: number;
  readonly absoluteExpiresAt: number;
}

export function isSessionExpired(state: SessionState, policy: SessionPolicy, now: number): boolean {
  // Toute comparaison avec NaN est fausse : une date illisible doit expirer la session.
  const dates = [now, state.createdAt, state.lastSeenAt, state.absoluteExpiresAt];
  if (!dates.every(Number.isFinite)) return true;
  if (now >= state.absoluteExpiresAt) return true;
  return now - state.lastSeenAt >= policy.inactiveMs;
}
