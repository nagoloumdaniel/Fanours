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
  'catalog.product_status_changed',
  'catalog.price_changed',
  'stock.adjusted',
  'stock.reserved',
  'stock.released',
  'stock.converted',
  'pricing.coupon_changed',
  'compliance.rule_changed',
  'compliance.alert_raised',
  'shipment.dispatched',
  'shipment.status_changed',
  'return.requested',
  'dispute.opened',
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
