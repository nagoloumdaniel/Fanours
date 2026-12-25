import { isIPv6 } from 'node:net';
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

/** Un abonné IPv6 dispose d'un /64 entier : c'est lui l'unité à limiter. */
export function networkOf(ip: string): string {
  const address = ip.split('%')[0] ?? ip;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  if (mapped !== undefined) return mapped;
  if (!isIPv6(address)) return address;
  const [head = '', tail] = address.split('::');
  const left = head.split(':').filter(Boolean);
  const right = (tail ?? '').split(':').filter(Boolean);
  const zeros = tail === undefined ? 0 : 8 - left.length - right.length;
  const groups = [...left, ...Array<string>(Math.max(zeros, 0)).fill('0'), ...right];
  const prefix = groups.slice(0, 4).map((group) => Number.parseInt(group, 16).toString(16));
  return `${prefix.join(':')}/64`;
}

export function clientOf(request: Request, logHashKey: string): Client {
  const ip = request.ip ?? 'unknown';
  return {
    correlationId: request.correlationId,
    ip,
    ipHash: hmac(logHashKey, networkOf(ip)),
    userAgent: request.get('user-agent')?.slice(0, 255) ?? null,
  };
}
