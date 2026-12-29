import { Catch, HttpException, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { ApiErrorBody, ApiErrorCode } from '@fanours/contracts';
import type { Logger } from '@fanours/observability';
import type { Request, Response } from 'express';
import { ZodError } from 'zod';

const STATUS: Record<ApiErrorCode, number> = {
  validation_failed: 400,
  unauthenticated: 401,
  invalid_credentials: 401,
  invalid_token: 400,
  session_expired: 401,
  forbidden: 403,
  mfa_required: 403,
  approval_required: 409,
  self_approval_forbidden: 403,
  not_found: 404,
  conflict: 409,
  order_limit: 409,
  pending_limit: 409,
  coupon_used: 409,
  payment_received: 409,
  dispatch_blocked: 409,
  order_paused: 429,
  order_unavailable: 409,
  rate_limited: 429,
  payload_too_large: 413,
  file_infected: 422,
  currency_unsupported: 409,
  upstream_unavailable: 502,
  internal_error: 500,
};

export class ApiError extends Error {
  readonly status: number;

  constructor(
    readonly code: ApiErrorCode,
    readonly retryAfterSeconds?: number,
    /** Codes et identifiants seulement : jamais de donnée ni de détail technique. */
    readonly details?: Record<string, string>,
  ) {
    super(code);
    this.status = STATUS[code];
  }
}

function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof ZodError) return new ApiError('validation_failed');
  // Le nom porte le statut et le code de Stripe, sans donnée : il est journalisé.
  if (describe(error).name.startsWith('Stripe')) return new ApiError('upstream_unavailable');
  const status =
    error instanceof HttpException
      ? error.getStatus()
      : (error as { status?: unknown } | null)?.status;
  if (status === 404) return new ApiError('not_found');
  if (status === 413) return new ApiError('payload_too_large');
  if (typeof status === 'number' && status < 500) return new ApiError('validation_failed');
  // Contraintes SQL : un refus métier, pas une panne. Le détail ne sort pas.
  const sqlState = describe(error).code;
  if (sqlState === '23505' || sqlState === '23503' || sqlState === '23P01') {
    return new ApiError('conflict');
  }
  if (sqlState === '23514') return new ApiError('validation_failed');
  return new ApiError('internal_error');
}

function describe(error: unknown): { name: string; code?: string } {
  const failure = error as { name?: unknown; code?: unknown; cause?: { code?: unknown } } | null;
  const code = failure?.cause?.code ?? failure?.code;
  return {
    name: typeof failure?.name === 'string' ? failure.name : 'unknown',
    ...(typeof code === 'string' && /^[A-Z0-9_]{1,40}$/.test(code) ? { code } : {}),
  };
}

/** Le client reçoit un code stable et une référence, jamais un détail technique. */
@Catch()
export class ApiErrorFilter implements ExceptionFilter {
  constructor(private readonly logger: Logger) {}

  catch(error: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const request = context.getRequest<Request>();
    const response = context.getResponse<Response>();
    const apiError = toApiError(error);
    const correlationId = request.correlationId;

    // Un refus de contrainte SQL répond 4xx, mais doit rester visible dans le journal.
    const refused = !(error instanceof ApiError) && /^23/.test(describe(error).code ?? '');
    const upstream = !(error instanceof ApiError) && apiError.code === 'upstream_unavailable';
    if (apiError.code === 'internal_error' || refused || upstream) {
      this.logger[refused ? 'warn' : 'error'](
        {
          correlation_id: correlationId,
          // Jamais le message : Drizzle y recopie les paramètres de la requête.
          error: describe(error),
        },
        'request.failed',
      );
    }
    if (apiError.retryAfterSeconds !== undefined) {
      response.setHeader('Retry-After', String(apiError.retryAfterSeconds));
    }
    const details =
      error instanceof ZodError
        ? Object.fromEntries(
            error.issues.map((issue) => [issue.path.join('.') || 'body', issue.code]),
          )
        : apiError.details;
    const body: ApiErrorBody = {
      error: {
        code: apiError.code,
        messageKey: `error.${apiError.code}`,
        correlationId,
        ...(details === undefined ? {} : { details }),
      },
    };
    response.status(apiError.status).json(body);
  }
}
