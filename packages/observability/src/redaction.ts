export const FORBIDDEN_KEYS = [
  'password',
  'password_confirmation',
  'current_password',
  'new_password',
  'token',
  'access_token',
  'refresh_token',
  'id_token',
  'authorization',
  'cookie',
  'set-cookie',
  'session_token',
  'session_id',
  'api_key',
  'apikey',
  'secret',
  'client_secret',
  'webhook_secret',
  'private_key',
  'credit_card',
  'card_number',
  'cvv',
  'cvc',
  'iban',
  'ssn',
  'tax_id',
  'totp_secret',
  'recovery_code',
  'mfa_secret',
  'otp',
  'email',
  'phone',
  'address',
  'first_name',
  'last_name',
  'full_name',
] as const;

const FORBIDDEN_KEY_SET = new Set<string>(FORBIDDEN_KEYS);

const VALUE_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(?:\d[ -]*?){13,19}\b/g, 'card'],
  [/\bsk_(?:live|test)_[A-Za-z0-9]{8,}\b/g, 'secret'],
  [/\bpk_(?:live|test)_[A-Za-z0-9]{8,}\b/g, 'secret'],
  [/\bAKIA[0-9A-Z]{16}\b/g, 'secret'],
  [/\bgh[pousr]_[A-Za-z0-9]{16,}\b/g, 'secret'],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, 'secret'],
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g, 'jwt'],
  [/\bBearer\s+[A-Za-z0-9._-]{10,}\b/gi, 'bearer'],
  [/\bBasic\s+[A-Za-z0-9+/=]{10,}\b/gi, 'basic'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, 'private_key'],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, 'email'],
];

const MASKED_EMAIL = /^(.)[^@]*(@.*)$/;

export function redactString(input: string): string {
  let output = input;
  for (const [pattern, kind] of VALUE_PATTERNS) {
    output = output.replace(pattern, (match) => {
      if (kind === 'email') {
        const masked = MASKED_EMAIL.exec(match);
        return masked ? `${masked[1]}***${masked[2]}` : '[REDACTED:email]';
      }
      return `[REDACTED:${kind}]`;
    });
  }
  return output;
}

export function redact(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[REDACTED:depth]';
  if (typeof value === 'string') return redactString(value);
  if (value === null || typeof value !== 'object' || value instanceof Date) return value;
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1));
  // name, message et stack d'une Error ne sont pas énumérables.
  const source: Record<string, unknown> =
    value instanceof Error
      ? { ...value, name: value.name, message: value.message, stack: value.stack }
      : (value as Record<string, unknown>);
  const output: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(source)) {
    output[key] = FORBIDDEN_KEY_SET.has(key.toLowerCase())
      ? '[REDACTED:key]'
      : redact(item, depth + 1);
  }
  return output;
}
