import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret } from '../common/envelope.js';
import {
  base32Decode,
  base32Encode,
  computeTotp,
  generateRecoveryCodes,
  generateTotpSecret,
  matchTotp,
  otpauthUrl,
} from '../common/totp.js';

const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

describe('TOTP (RFC 6238)', () => {
  it('encode en base32 sans perte', () => {
    const seed = Buffer.from('12345678901234567890');
    expect(base32Encode(seed)).toBe(RFC_SECRET);
    expect(base32Decode(RFC_SECRET)).toEqual(seed);
  });

  it.each([
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ])('reproduit le vecteur t=%i', (seconds, expected) => {
    const counter = Math.floor(seconds / 30);
    expect(computeTotp(RFC_SECRET, counter, 8)).toBe(expected);
    expect(computeTotp(RFC_SECRET, counter)).toBe(expected.slice(-6));
  });

  it('tolère un pas d’écart, pas deux', () => {
    const secret = generateTotpSecret();
    const now = 1_700_000_000_000;
    const counter = Math.floor(now / 30_000);
    for (const offset of [-1, 0, 1]) {
      expect(matchTotp(secret, computeTotp(secret, counter + offset), now)).toBe(counter + offset);
    }
    expect(matchTotp(secret, computeTotp(secret, counter - 2), now)).toBeNull();
    expect(matchTotp(secret, '123', now)).toBeNull();
  });

  it('produit une URI otpauth', () => {
    const url = new URL(otpauthUrl('JBSWY3DPEHPK3PXP', 'a@b.test'));
    expect(url.protocol).toBe('otpauth:');
    expect(url.searchParams.get('secret')).toBe('JBSWY3DPEHPK3PXP');
    expect(url.searchParams.get('issuer')).toBe('Fanours');
  });

  it('génère 10 codes de récupération sans caractère ambigu', () => {
    const codes = generateRecoveryCodes();
    expect(new Set(codes).size).toBe(10);
    for (const code of codes) expect(code).toMatch(/^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/);
  });
});

describe('secret chiffré au repos', () => {
  const key = randomBytes(32);

  it('chiffre avec un IV neuf et lie le secret à son compte', () => {
    const first = encryptSecret(key, 'SECRET', 'user-1');
    expect(first).not.toContain('SECRET');
    expect(encryptSecret(key, 'SECRET', 'user-1')).not.toBe(first);
    expect(decryptSecret(key, first, 'user-1')).toBe('SECRET');
    expect(() => decryptSecret(key, first, 'user-2')).toThrow();
    expect(() => decryptSecret(randomBytes(32), first, 'user-1')).toThrow();
  });
});
