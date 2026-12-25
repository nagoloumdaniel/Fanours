import { newCorrelationId } from '@fanours/observability';
import type { NextFunction, Request, Response } from 'express';
import type { z } from 'zod';
import type { SessionContext } from '../modules/auth/sessions.js';
import { hmac } from './crypto.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      correlationId: string;
      auth?: SessionContext;
    }
  }
}

export function requestContext(request: Request, response: Response, next: NextFunction): void {
  request.correlationId = newCorrelationId();
  response.setHeader('X-Correlation-Id', request.correlationId);
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
}

/** Enveloppe de réponse, validée en sortie : un champ en trop fait échouer. */
export function reply<T>(request: Request, schema: z.ZodType<T>, data: T) {
  return { data: schema.parse(data), correlationId: request.correlationId };
}

export interface Client {
  readonly correlationId: string;
  readonly ip: string;
  readonly ipHash: string;
  readonly userAgent: string | null;
}

export function clientOf(request: Request, logHashKey: string): Client {
  const ip = request.ip ?? 'unknown';
  return {
    correlationId: request.correlationId,
    ip,
    ipHash: hmac(logHashKey, ip),
    userAgent: request.get('user-agent')?.slice(0, 255) ?? null,
  };
}
