import { isIPv6 } from 'node:net';
import {
  createMetrics,
  formatTraceparent,
  newCorrelationId,
  newSpanId,
  newTraceId,
  parseTraceparent,
  type Logger,
} from '@fanours/observability';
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

/**
 * Pose l'identifiant de corrélation et la trace W3C, puis journalise et compte
 * chaque réponse. La route est le motif déclaré, jamais l'adresse : elle peut
 * porter un jeton, et multiplierait les séries de métriques.
 */
export function requestContext(logger: Logger) {
  const metrics = createMetrics('http_requests');
  const handler = (request: Request, response: Response, next: NextFunction): void => {
    const started = process.hrtime.bigint();
    // Jamais repris du client : il figure dans le journal d'audit.
    request.correlationId = newCorrelationId();
    const traceId = parseTraceparent(request.get('traceparent') ?? '')?.traceId ?? newTraceId();
    response.setHeader('X-Correlation-Id', request.correlationId);
    response.setHeader('traceparent', formatTraceparent(traceId, newSpanId(), true));
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    response.on('finish', () => {
      const route = (request.route as { path?: string } | undefined)?.path ?? 'unmatched';
      const seconds = Number(process.hrtime.bigint() - started) / 1e9;
      const status = response.statusCode;
      metrics.observe({ method: request.method, route, status: String(status) }, seconds);
      logger.info(
        {
          correlation_id: request.correlationId,
          trace_id: traceId,
          method: request.method,
          route,
          status,
          duration_ms: Math.round(seconds * 1e5) / 100,
          ...(request.auth ? { user_id_hash: logger.hashUserId(request.auth.userId) } : {}),
        },
        'http.request',
      );
    });
    next();
  };
  return { handler, metrics };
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
