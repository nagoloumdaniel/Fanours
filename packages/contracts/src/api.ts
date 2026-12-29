export const API_ERROR_CODES = [
  'validation_failed',
  'unauthenticated',
  'invalid_credentials',
  'invalid_token',
  'session_expired',
  'forbidden',
  'mfa_required',
  'approval_required',
  'self_approval_forbidden',
  'not_found',
  'conflict',
  'order_limit',
  'pending_limit',
  'coupon_used',
  'payment_received',
  'dispatch_blocked',
  'order_paused',
  'order_unavailable',
  'rate_limited',
  'payload_too_large',
  'file_infected',
  'currency_unsupported',
  'upstream_unavailable',
  'internal_error',
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

export interface ApiErrorBody {
  readonly error: {
    readonly code: ApiErrorCode;
    readonly messageKey: string;
    readonly correlationId: string;
    readonly details?: Readonly<Record<string, string>>;
  };
}

export interface ApiEnvelope<T> {
  readonly data: T;
  readonly correlationId: string;
}
