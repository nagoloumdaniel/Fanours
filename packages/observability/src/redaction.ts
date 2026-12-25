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
  'csrf_token',
  'stripe_signature',
] as const;

// Comparaison sans casse ni séparateur : accessToken, access-token et access_token sont une clé.
function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}

const FORBIDDEN_KEY_SET = new Set<string>(FORBIDDEN_KEYS.map(normalizeKey));
const FORBIDDEN_SUFFIXES =
  /(?:password|passwd|passwordhash|token|secret|secretkey|secretaccesskey|apikey|privatekey|cookie|authorization|signature|recoverycodes?|email|phone|phonenumber)$/;

function isForbiddenKey(key: string): boolean {
  const normalized = normalizeKey(key);
  return FORBIDDEN_KEY_SET.has(normalized) || FORBIDDEN_SUFFIXES.test(normalized);
}

const VALUE_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bsk_(?:live|test)_[A-Za-z0-9]{8,}\b/g, 'secret'],
  [/\bpk_(?:live|test)_[A-Za-z0-9]{8,}\b/g, 'secret'],
  [/\bAKIA[0-9A-Z]{16}\b/g, 'secret'],
  [/\bgh[pousr]_[A-Za-z0-9]{16,}\b/g, 'secret'],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, 'secret'],
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g, 'jwt'],
  [/\bBearer\s+[A-Za-z0-9._-]{10,}\b/gi, 'bearer'],
  [/\bBasic\s+[A-Za-z0-9+/=]{10,}\b/gi, 'basic'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, 'private_key'],
  [/[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,255}\.[A-Za-z]{2,}/g, 'email'],
];

const MASKED_EMAIL = /^(.)[^@]*(@.*)$/;
// Tout ce qui précède le dernier @ de l'autorité : un mot de passe peut contenir un @.
const URL_CREDENTIALS = /\b([a-z][a-z0-9+.-]{0,30}:\/\/)[^\s/?#]+@/gi;
const SECRET_PARAM_NAME = /(?:token|code|key|secret|password|signature)$/i;
const SECRET_PARAM =
  /((?:^|[?&#;\s])[\w.%-]*(?:token|code|key|secret|password|signature)=)[^&#\s"'<>]+/gi;

// Le premier groupe capture les UUID pour les laisser intacts.
const UUID_OR_DIGITS =
  /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})|(?<![a-z0-9])\d(?:[ -]*\d)*(?![a-z0-9])/gi;

function passesLuhn(digits: string): boolean {
  let sum = 0;
  for (let index = 0; index < digits.length; index += 1) {
    let digit = Number(digits[digits.length - 1 - index]);
    if (index % 2 === 1) digit = digit * 2 - (digit > 4 ? 9 : 0);
    sum += digit;
  }
  return sum % 10 === 0;
}

// Cherche la carte parmi les groupes : « 4242 4242 4242 4242 123 » garde seulement le 123.
function redactCards(run: string): string {
  // Indices pairs : chiffres ; indices impairs : séparateurs.
  const parts = run.split(/([ -]+)/);
  let output = '';
  for (let start = 0; start < parts.length; start += 2) {
    let digits = '';
    let end = -1;
    for (let index = start; index < parts.length && digits.length <= 19; index += 2) {
      digits += parts[index] ?? '';
      if (digits.length >= 13 && digits.length <= 19 && passesLuhn(digits)) end = index;
    }
    output += end < 0 ? (parts[start] ?? '') : '[REDACTED:card]';
    if (end >= 0) start = end;
    output += parts[start + 1] ?? '';
  }
  return output;
}

export function redactString(input: string): string {
  let output = input
    .replace(URL_CREDENTIALS, '$1[REDACTED:credentials]@')
    .replace(SECRET_PARAM, '$1[REDACTED:param]')
    .replace(UUID_OR_DIGITS, (match, uuid?: string) => uuid ?? redactCards(match));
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

const MAX_DEPTH = 8;
// Borne le travail : un graphe dense a un nombre de chemins exponentiel.
const MAX_NODES = 1_000;

interface Walk {
  readonly ancestors: Set<object>;
  budget: number;
}

function redactEntries(
  entries: Iterable<readonly [unknown, unknown]>,
  depth: number,
  walk: Walk,
): Record<string, unknown> {
  return Object.fromEntries(
    Array.from(entries, ([rawKey, item]) => {
      const key = String(rawKey);
      return [key, isForbiddenKey(key) ? '[REDACTED:key]' : visit(item, depth + 1, walk)];
    }),
  );
}

function redactObject(value: object, depth: number, walk: Walk): unknown {
  const list = (items: Iterable<unknown>) =>
    Array.from(items, (item) => visit(item, depth + 1, walk));
  if (Array.isArray(value) || value instanceof Set) return list(value);
  if (value instanceof URLSearchParams) {
    // Même règle que pour les paramètres lus dans une chaîne.
    const safe = Array.from(value, ([name, item]) => {
      const secret = SECRET_PARAM_NAME.test(name);
      return [name, secret ? '[REDACTED:param]' : item] as const;
    });
    return redactEntries(safe, depth, walk);
  }
  if (value instanceof Map || value instanceof Headers) {
    return redactEntries(value.entries(), depth, walk);
  }
  if (value instanceof URL) return redactString(value.href);
  if (value instanceof Error) {
    // name, message, stack, cause et errors ne sont pas énumérables.
    const source: Record<string, unknown> = {
      ...value,
      name: value.name,
      message: value.message,
      stack: value.stack,
    };
    if ('cause' in value) source['cause'] = value.cause;
    if (value instanceof AggregateError) source['errors'] = value.errors;
    return redactEntries(Object.entries(source), depth, walk);
  }
  if ('toJSON' in value && typeof value.toJSON === 'function') {
    const json: unknown = (value as { toJSON(): unknown }).toJSON();
    if (json !== value) return visit(json, depth + 1, walk);
  }
  return redactEntries(Object.entries(value), depth, walk);
}

function visit(value: unknown, depth: number, walk: Walk): unknown {
  if (depth > MAX_DEPTH) return '[REDACTED:depth]';
  if (typeof value === 'string') return redactString(value);
  if (value === null || typeof value !== 'object' || value instanceof Date) return value;
  // Avant toJSON : Buffer en a un, qui sort les octets un à un.
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return '[REDACTED:binary]';
  if (walk.ancestors.has(value)) return '[REDACTED:circular]';
  if (walk.budget <= 0) return '[REDACTED:budget]';
  walk.budget -= 1;
  walk.ancestors.add(value);
  try {
    return redactObject(value, depth, walk);
  } finally {
    walk.ancestors.delete(value);
  }
}

export function redact(value: unknown): unknown {
  return visit(value, 0, { ancestors: new Set(), budget: MAX_NODES });
}
