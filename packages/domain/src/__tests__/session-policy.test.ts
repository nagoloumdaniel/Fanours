import { describe, expect, it } from 'vitest';
import { isSessionExpired, sessionPolicy, type SessionState } from '../session-policy.js';

const policy = sessionPolicy('client');
const state: SessionState = { createdAt: 0, lastSeenAt: 0, absoluteExpiresAt: 10_000_000 };

describe('isSessionExpired', () => {
  it('garde une session active', () => {
    expect(isSessionExpired(state, policy, 1000)).toBe(false);
  });

  it('expire par inactivite et par duree absolue', () => {
    expect(isSessionExpired(state, policy, policy.inactiveMs)).toBe(true);
    expect(isSessionExpired({ ...state, lastSeenAt: 10_000_000 }, policy, 10_000_000)).toBe(true);
  });

  it.each(['createdAt', 'lastSeenAt', 'absoluteExpiresAt'] as const)(
    'expire si %s est NaN',
    (field) => {
      expect(isSessionExpired({ ...state, [field]: Number.NaN }, policy, 1000)).toBe(true);
    },
  );

  it('expire si now est NaN', () => {
    expect(isSessionExpired(state, policy, Number.NaN)).toBe(true);
  });
});
