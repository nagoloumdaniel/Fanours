import { createHmac, randomBytes, randomInt } from 'node:crypto';
import { safeEqual } from './crypto.js';

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const PERIOD_SECONDS = 30;

export function base32Encode(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of bytes) {
    value = ((value << 8) | byte) & 0xfff;
    bits += 8;
    for (; bits >= 5; bits -= 5) output += BASE32.charAt((value >>> (bits - 5)) & 31);
  }
  return bits > 0 ? output + BASE32.charAt((value << (5 - bits)) & 31) : output;
}

export function base32Decode(text: string): Buffer {
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of text) {
    const index = BASE32.indexOf(char);
    if (index < 0) throw new Error('base32 invalide');
    value = ((value << 5) | index) & 0xfff;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

/** HMAC-SHA1 et troncature dynamique de la RFC 4226. */
export function computeTotp(secret: string, counter: number, digits = 6): string {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac('sha1', base32Decode(secret)).update(message).digest();
  const offset = digest.readUInt8(digest.length - 1) & 0x0f;
  const binary = digest.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 10 ** digits).padStart(digits, '0');
}

/**
 * Compteur du code, à un pas près, sinon `null`. L'appelant refuse un compteur
 * déjà utilisé (anti-rejeu).
 */
export function matchTotp(secret: string, code: string, nowMs = Date.now()): number | null {
  const current = Math.floor(nowMs / 1000 / PERIOD_SECONDS);
  const match = [current - 1, current, current + 1].filter((counter) =>
    safeEqual(computeTotp(secret, counter), code),
  );
  return match.at(-1) ?? null;
}

export function otpauthUrl(secret: string, account: string, issuer = 'Fanours'): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  const query = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: '6',
    period: String(PERIOD_SECONDS),
  });
  return `otpauth://totp/${label}?${query.toString()}`;
}

// Sans I, O, 0 ni 1. 32 symboles, 10 caractères : 50 bits.
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateRecoveryCodes(count = 10): string[] {
  const block = () =>
    Array.from({ length: 5 }, () => RECOVERY_ALPHABET.charAt(randomInt(32))).join('');
  return Array.from({ length: count }, () => `${block()}-${block()}`);
}

export function normalizeRecoveryCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '');
}
