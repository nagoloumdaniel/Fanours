import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';

export function hmac(key: string, value: string): string {
  return createHmac('sha256', key).update(value, 'utf8').digest('hex');
}

/** Comparaison à temps constant. */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function newNumericCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}
