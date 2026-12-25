import { describe, expect, it } from 'vitest';
import { redact, redactString } from '../redaction.js';

type Dict = Record<string, unknown>;

describe('cles normalisees', () => {
  it.each([
    'accessToken',
    'refreshToken',
    'sessionId',
    'clientSecret',
    'passwordHash',
    'totpSecret',
    'x-api-key',
    'firstName',
    'lastName',
    'csrfToken',
    'X-CSRF-Token',
    'stripe-signature',
    'Set-Cookie',
    'recoveryCodes',
    'customerEmail',
    'secretAccessKey',
  ])('masque %s', (key) => {
    expect((redact({ [key]: 'valeur' }) as Dict)[key]).toBe('[REDACTED:key]');
  });

  it('garde les champs techniques legitimes', () => {
    const fields = { session_id_hash: 'h', user_id_hash: 'h', route: '/fr/', code: 'E1' };
    expect(redact(fields)).toEqual(fields);
  });
});

describe('URL dans les chaines', () => {
  it.each([
    'postgres://admin:s3cr3t@db:5432/app',
    'redis://:s3cr3t@cache:6379',
    'https://u:s3cr@3t@host.example/x',
    'https://host/cb?token=s3cr3t',
    'https://host/cb?a=1&code=s3cr3t#x',
    'https://host/cb?api_key=s3cr3t',
    'https://host/cb#access_token=s3cr3t',
    'https://host/o?X-Amz-Signature=s3cr3t',
    'client_secret=s3cr3t&password=s3cr3t',
  ])('masque le secret de %s', (input) => {
    expect(redactString(input)).not.toMatch(/s3cr|3t@/);
  });

  it('garde les autres parametres', () => {
    expect(redactString('/x?page=2&token=abc')).toBe('/x?page=2&token=[REDACTED:param]');
  });
});

describe('motif carte', () => {
  it.each([
    '01890f3e-1234-7123-8123-123456789012',
    '00000000-0000-7000-8000-424242424242',
    '4242424242424242424242424',
    'commande 1234567890123456',
    'ref-a4242424242424242b',
  ])('laisse intact %s', (input) => {
    expect(redactString(input)).toBe(input);
  });

  it.each([
    ['4242424242424242', '[REDACTED:card]'],
    ['4242-4242-4242-4242', '[REDACTED:card]'],
    ['4242 4242 4242 4242 123', '[REDACTED:card] 123'],
    ['12 4242424242424242', '12 [REDACTED:card]'],
    ['378282246310005.', '[REDACTED:card].'],
  ])('masque %s', (input, expected) => {
    expect(redactString(input)).toBe(expected);
  });
});

describe('types speciaux', () => {
  it('ne sort pas les octets', () => {
    for (const value of [Buffer.from('secret'), new Uint8Array([1, 2]), new ArrayBuffer(4)]) {
      expect(redact(value)).toBe('[REDACTED:binary]');
    }
  });

  it('traite Map, Set, URL, Headers, URLSearchParams et toJSON', () => {
    const result = redact({
      map: new Map([['password', 'x']]),
      set: new Set(['a@b.com']),
      url: new URL('https://u:pw@host.example/?token=abc'),
      headers: new Headers({ authorization: 'x' }),
      params: new URLSearchParams('code=abc'),
      custom: { toJSON: () => ({ refreshToken: 'x' }) },
    });
    expect(result).toEqual({
      map: { password: '[REDACTED:key]' },
      set: ['a***@b.com'],
      url: 'https://[REDACTED:credentials]@host.example/?token=[REDACTED:param]',
      headers: { authorization: '[REDACTED:key]' },
      params: { code: '[REDACTED:param]' },
      custom: { refreshToken: '[REDACTED:key]' },
    });
  });

  it('redige Error.cause et AggregateError', () => {
    const error = new Error('haut', { cause: new Error('pour a@b.com') });
    expect((redact(error) as { cause: Dict }).cause['message']).toBe('pour a***@b.com');
    const aggregate = new AggregateError([new Error('pour a@b.com')], 'x');
    expect((redact(aggregate) as { errors: Dict[] }).errors[0]?.['message']).toBe(
      'pour a***@b.com',
    );
  });
});

describe('cycles', () => {
  it('coupe les references circulaires sans explosion', () => {
    const node: Dict = {};
    for (let index = 0; index < 12; index += 1) node[`k${index}`] = node;
    const result = redact(node) as Dict;
    expect(result['k0']).toBe('[REDACTED:circular]');
  });

  it('borne le travail sur un graphe dense', () => {
    const nodes: Dict[] = Array.from({ length: 12 }, () => ({}));
    for (const node of nodes) nodes.forEach((other, index) => (node[`k${index}`] = other));
    expect(JSON.stringify(redact(nodes[0])).length).toBeLessThan(1_000_000);
  });

  it('garde un objet partage non circulaire', () => {
    const shared = { a: 1 };
    expect(redact({ x: shared, y: shared })).toEqual({ x: shared, y: shared });
  });
});
