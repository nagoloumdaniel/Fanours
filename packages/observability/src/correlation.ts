import { randomBytes, randomUUID } from 'node:crypto';

export function newCorrelationId(): string {
  return randomUUID();
}

export function newTraceId(): string {
  return randomBytes(16).toString('hex');
}

export function newSpanId(): string {
  return randomBytes(8).toString('hex');
}

export function formatTraceparent(traceId: string, spanId: string, sampled: boolean): string {
  const flags = sampled ? '01' : '00';
  return `00-${traceId}-${spanId}-${flags}`;
}

export function parseTraceparent(
  value: string,
): { traceId: string; spanId: string; sampled: boolean } | null {
  const match = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/.exec(value);
  if (!match) return null;
  const [, traceId = '', spanId = '', flags] = match;
  return { traceId, spanId, sampled: flags === '01' };
}
