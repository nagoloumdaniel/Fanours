export const EVENT_TYPES = [
  'user.registered',
  'user.email_verified',
  'user.logged_in',
  'user.logged_out',
  'user.password_changed',
  'mfa.enrolled',
  'mfa.verified',
  'mfa.recovery_code_used',
  'session.revoked',
  'audit.control_event',
] as const;

export type EventType = (typeof EVENT_TYPES)[number];

export interface EventEnvelope<TPayload = Record<string, unknown>> {
  readonly id: string;
  readonly type: EventType;
  readonly occurredAt: string;
  readonly correlationId: string;
  readonly aggregateId: string;
  readonly payload: TPayload;
}
