import { describe, expect, it } from 'vitest';
import { redact, redactString } from '../redaction.js';

describe('redactString', () => {
  it('masque une carte bancaire', () => {
    expect(redactString('carte 4242 4242 4242 4242')).toBe('carte [REDACTED:card]');
  });

  it('masque une cle secrete', () => {
    expect(redactString('sk_live_abcdefghijkl')).toContain('[REDACTED:secret]');
  });

  it('masque un JWT', () => {
    expect(redactString('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcdefg')).toContain(
      '[REDACTED:jwt]',
    );
  });

  it('partiellement masque un email', () => {
    expect(redactString('contact@fanours.com')).toBe('c***@fanours.com');
  });

  it('ne touche pas une phrase normale', () => {
    expect(redactString('catalogue de gobelets isothermes')).toBe(
      'catalogue de gobelets isothermes',
    );
  });
});

describe('redact', () => {
  it('redige les cles interdites', () => {
    const result = redact({ password: 'hunter2', email: 'a@b.com', route: '/fr/' }) as Record<
      string,
      unknown
    >;
    expect(result['password']).toBe('[REDACTED:key]');
    expect(result['email']).toBe('[REDACTED:key]');
    expect(result['route']).toBe('/fr/');
  });

  it('redige recursivement les objets imbriques', () => {
    const result = redact({ user: { ssn: '123456789' } }) as Record<
      string,
      Record<string, unknown>
    >;
    expect(result['user']?.['ssn']).toBe('[REDACTED:key]');
  });

  it('conserve les erreurs et les dates en les redigeant', () => {
    const result = redact({
      error: new Error('echec pour contact@fanours.com'),
      at: new Date('2026-01-01T00:00:00Z'),
    }) as { error: { name: string; message: string; stack: string }; at: Date };
    expect(result.error.name).toBe('Error');
    expect(result.error.message).toBe('echec pour c***@fanours.com');
    expect(result.error.stack).not.toContain('contact@');
    expect(result.at.toISOString()).toBe('2026-01-01T00:00:00.000Z');
  });
});
