// Stripe par son API HTTP, page de paiement hébergée : aucune donnée de carte ici.
// Aucune erreur ne recopie la clé, la requête ni la réponse.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

export const STRIPE_API_VERSION = '2026-12-16.endive';
export const STRIPE_SIGNATURE_HEADER = 'stripe-signature';
/** Au-delà, un message signé est tenu pour rejoué. */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

/**
 * Devises vendues que Stripe accepte, avec nos unités mineures (XAF, XOF et JPY
 * sans décimale). Toute autre est refusée, jamais convertie.
 * https://docs.stripe.com/currencies, consulté le 2026-12-27.
 */
export const STRIPE_CURRENCIES: ReadonlySet<string> = new Set([
  'CNY',
  'EUR',
  'JPY',
  'USD',
  'XAF',
  'XOF',
]);

export interface StripeData {
  /** Session de paiement ou remboursement chez Stripe. */
  readonly reference: string;
  readonly amountMinor: number;
  readonly currency: string;
}

export interface StripeEvent {
  readonly id: string;
  readonly type:
    | 'payment.processing'
    | 'payment.succeeded'
    | 'payment.failed'
    | 'refund.succeeded'
    | 'refund.failed';
  readonly data: StripeData;
}

export interface StripeMovement {
  readonly reference: string;
  readonly kind: 'payment' | 'refund';
  readonly currency: string;
  readonly minor: number;
}

export interface SessionInput {
  readonly idempotencyKey: string;
  readonly orderId: string;
  /** Ligne unique affichée sur la page de paiement. */
  readonly label: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly successUrl: string;
  readonly cancelUrl: string;
  /** Secondes. Fixe pour une même clé, sinon Stripe refuse la reprise. */
  readonly expiresAt: number;
  readonly locale: 'fr' | 'en' | 'zh' | 'auto';
}

export interface Stripe {
  /** Clé de test : aucun argent réel. */
  readonly isTest: boolean;
  createSession(input: SessionInput): Promise<{ reference: string }>;
  /** `null` : la page est fermée (payée ou expirée). */
  pageUrl(session: string): Promise<string | null>;
  /** Expire la page. `paid` : elle a abouti, l'argent est parti ou en route. */
  closeSession(session: string): Promise<'closed' | 'paid'>;
  refund(input: {
    session: string;
    refundId: string;
    amountMinor: number;
  }): Promise<{ reference: string }>;
  /** Mouvements confirmés d'un jour (UTC). Stripe les garde 30 jours. */
  movements(day: string): Promise<StripeMovement[]>;
  /** `null` : signature absente, fausse, périmée ou corps illisible. */
  verifyWebhook(rawBody: string, header: string | undefined): StripeEvent | 'ignored' | null;
}

export function verifyStripeSignature(
  secret: string,
  rawBody: string,
  header: string | undefined,
  nowSeconds = Math.floor(Date.now() / 1000),
): boolean {
  // Plusieurs `v1` pendant une rotation de secret ; `v0` ne prouve rien.
  const parts = (header ?? '').split(',').map((part) => part.split('=', 2));
  const timestamp = parts.find(([name]) => name === 't')?.[1] ?? '';
  if (!/^\d{1,12}$/.test(timestamp)) return false;
  if (Math.abs(nowSeconds - Number(timestamp)) > SIGNATURE_TOLERANCE_SECONDS) return false;
  const expected = Buffer.from(
    createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex'),
  );
  return parts.some(([name, value]) => {
    const given = Buffer.from(value ?? '');
    return name === 'v1' && given.length === expected.length && timingSafeEqual(given, expected);
  });
}

const id = z.string().min(1).max(200);
const amount = z.number().int().positive();
const currency = z.string().regex(/^[a-zA-Z]{3}$/);
const metadata = z.record(z.string(), z.string()).nullish();

const sessionObject = z.object({
  id,
  mode: z.string(),
  payment_status: z.enum(['paid', 'unpaid', 'no_payment_required']),
  amount_total: amount,
  currency,
  metadata,
});
const refundObject = z.object({
  id,
  status: z.string().nullish(),
  amount,
  currency,
  metadata,
});
const envelope = z.object({ id, type: z.string(), data: z.object({ object: z.unknown() }) });

const SESSION_EVENTS: Record<string, StripeEvent['type'] | 'by_status'> = {
  'checkout.session.completed': 'by_status',
  'checkout.session.async_payment_succeeded': 'payment.succeeded',
  'checkout.session.async_payment_failed': 'payment.failed',
  'checkout.session.expired': 'payment.failed',
};
const REFUND_EVENTS = ['refund.created', 'refund.updated', 'refund.failed'];

const dataOf = (reference: string, amountMinor: number, code: string): StripeData => ({
  reference,
  amountMinor,
  currency: code.toUpperCase(),
});

/**
 * Traduit un message de Stripe. `ignored` : type non suivi, ou objet que la
 * boutique n'a pas créé (sans nos métadonnées). `null` : illisible.
 */
export function readStripeEvent(raw: unknown): StripeEvent | 'ignored' | null {
  const message = envelope.safeParse(raw);
  if (!message.success) return null;
  const { id: eventId, type, data } = message.data;

  const sessionType = Object.hasOwn(SESSION_EVENTS, type) ? SESSION_EVENTS[type] : undefined;
  if (sessionType !== undefined) {
    const found = sessionObject.safeParse(data.object);
    if (!found.success) return null;
    const session = found.data;
    if (session.mode !== 'payment' || !session.metadata?.['order_id']) return 'ignored';
    const paid = session.payment_status === 'paid';
    // Un moyen de paiement différé termine la page sans avoir encaissé. Aucun montant
    // nul n'est vendu : « sans paiement requis » ne règle donc rien.
    const meaning =
      sessionType === 'by_status'
        ? paid
          ? 'payment.succeeded'
          : session.payment_status === 'unpaid'
            ? 'payment.processing'
            : null
        : sessionType === 'payment.succeeded' && !paid
          ? null
          : sessionType;
    if (meaning === null) return 'ignored';
    return {
      id: eventId,
      type: meaning,
      data: dataOf(session.id, session.amount_total, session.currency),
    };
  }

  if (!REFUND_EVENTS.includes(type)) return 'ignored';
  const found = refundObject.safeParse(data.object);
  if (!found.success) return null;
  const refund = found.data;
  // Un remboursement fait ailleurs n'a pas de ligne ici : le rapprochement le montre.
  if (!refund.metadata?.['refund_id']) return 'ignored';
  const status =
    refund.status === 'succeeded'
      ? 'refund.succeeded'
      : refund.status === 'failed' || refund.status === 'canceled'
        ? 'refund.failed'
        : null;
  if (status === null) return 'ignored';
  return { id: eventId, type: status, data: dataOf(refund.id, refund.amount, refund.currency) };
}

/** Argent réellement passé, y compris hors de la boutique pour les remboursements. */
function movementOf(type: string, object: unknown): StripeMovement | null {
  if (type.startsWith('refund.')) {
    const refund = refundObject.safeParse(object);
    if (!refund.success || refund.data.status !== 'succeeded') return null;
    const { id: reference, amount: minor, currency: code } = refund.data;
    return { reference, kind: 'refund', currency: code.toUpperCase(), minor };
  }
  const session = sessionObject.safeParse(object);
  if (!session.success || session.data.payment_status !== 'paid') return null;
  if (!session.data.metadata?.['order_id']) return null;
  const { id: reference, amount_total: minor, currency: code } = session.data;
  return { reference, kind: 'payment', currency: code.toUpperCase(), minor };
}

const STATEMENT_EVENTS = [
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'refund.created',
  'refund.updated',
];

/** Seul le nom est gardé par les journaux. */
function failure(name: string): Error {
  const error = new Error('appel à Stripe en échec');
  error.name = name;
  return error;
}

const created = z.object({ id });
const openedSession = z.object({
  status: z.string().nullable(),
  url: z.url({ protocol: /^https$/ }).nullable(),
  payment_intent: z.string().nullable(),
});
const refundPage = z.object({ data: z.array(z.object({ id, metadata })) });
const expiredSession = z.object({ status: z.literal('expired') });
const mode = z.object({ livemode: z.boolean() });
const eventPage = z.object({
  has_more: z.boolean(),
  data: z.array(envelope),
});

interface Options {
  readonly secretKey: string;
  readonly webhookSecret: string;
  readonly baseUrl?: string | undefined;
  readonly timeoutMs?: number;
}

function stripeClient(options: Options): Stripe {
  const { secretKey, webhookSecret, baseUrl = 'https://api.stripe.com' } = options;
  const { timeoutMs = 10_000 } = options;
  const isTest = !LIVE_KEY.test(secretKey);

  async function call<T>(
    schema: z.ZodType<T>,
    path: string,
    params: URLSearchParams,
    idempotencyKey?: string | null,
  ): Promise<T> {
    // Avec une clé d'idempotence, ou `null` : écriture (POST). Sinon : lecture (GET).
    const write = idempotencyKey !== undefined;
    let response: Response;
    let body: unknown;
    try {
      response = await fetch(`${baseUrl}${path}${write ? '' : `?${params.toString()}`}`, {
        method: write ? 'POST' : 'GET',
        headers: {
          authorization: `Bearer ${secretKey}`,
          'stripe-version': STRIPE_API_VERSION,
          ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
        },
        ...(write ? { body: params } : {}),
        // Une redirection emporterait la clé ailleurs.
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
      body = await response.json();
    } catch {
      throw failure('StripeRequestFailed_network');
    }
    if (!response.ok) {
      // Le code est un identifiant court ; le message peut citer la requête.
      const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
      const suffix = typeof code === 'string' && /^[a-z_]{1,60}$/.test(code) ? `_${code}` : '';
      throw failure(`StripeRequestFailed_${response.status}${suffix}`);
    }
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw failure('StripeResponseInvalid');
    return parsed.data;
  }

  const session = (reference: string) =>
    call(
      openedSession,
      `/v1/checkout/sessions/${encodeURIComponent(reference)}`,
      new URLSearchParams(),
    );

  return {
    isTest,

    async createSession(input) {
      const params = new URLSearchParams({
        mode: 'payment',
        'line_items[0][quantity]': '1',
        'line_items[0][price_data][currency]': input.currency.toLowerCase(),
        'line_items[0][price_data][unit_amount]': String(input.amountMinor),
        'line_items[0][price_data][product_data][name]': input.label,
        'metadata[order_id]': input.orderId,
        'payment_intent_data[metadata][order_id]': input.orderId,
        client_reference_id: input.orderId,
        success_url: input.successUrl,
        cancel_url: input.cancelUrl,
        expires_at: String(input.expiresAt),
        locale: input.locale,
        // Le montant et la devise affichés sont ceux du serveur, sans conversion.
        'adaptive_pricing[enabled]': 'false',
      });
      // Mêmes paramètres, même clé : la même page. Un paramètre qui change donne une
      // autre clé, sinon Stripe refuse la demande pendant 24 h.
      const print = createHash('sha256').update(params.toString()).digest('hex').slice(0, 16);
      const made = await call(
        created,
        '/v1/checkout/sessions',
        params,
        `fanours-session-${input.idempotencyKey}-${print}`,
      );
      return { reference: made.id };
    },

    async pageUrl(reference) {
      const found = await session(reference);
      return found.status === 'open' ? found.url : null;
    },

    async closeSession(reference) {
      try {
        // Sans clé d'idempotence : une seconde expiration est sans effet, et une clé
        // garderait une erreur passagère pendant 24 h.
        await call(
          expiredSession,
          `/v1/checkout/sessions/${encodeURIComponent(reference)}/expire`,
          new URLSearchParams(),
          null,
        );
        return 'closed';
      } catch (error) {
        // Page inconnue de Stripe : personne ne peut la payer.
        if ((error as Error).name.startsWith('StripeRequestFailed_404')) return 'closed';
        // Refus : la page n'est plus ouverte, ou Stripe est en panne. Son état tranche.
        const { status } = await session(reference);
        if (status === 'complete') return 'paid';
        if (status === 'expired') return 'closed';
        throw error;
      }
    },

    async refund({ session: reference, refundId, amountMinor }) {
      const { payment_intent: intent } = await session(reference);
      if (intent === null) throw failure('StripeResponseInvalid');
      // Stripe oublie une clé d'idempotence après 24 h : on cherche d'abord.
      const known = await call(
        refundPage,
        '/v1/refunds',
        new URLSearchParams({ payment_intent: intent, limit: '100' }),
      );
      const sent = known.data.find((entry) => entry.metadata?.['refund_id'] === refundId);
      if (sent) return { reference: sent.id };
      const made = await call(
        created,
        '/v1/refunds',
        new URLSearchParams({
          payment_intent: intent,
          amount: String(amountMinor),
          'metadata[refund_id]': refundId,
        }),
        `fanours-refund-${refundId}`,
      );
      return { reference: made.id };
    },

    async movements(day) {
      const from = Date.parse(`${day}T00:00:00Z`) / 1000;
      const found: StripeMovement[] = [];
      let after: string | undefined;
      for (;;) {
        const params = new URLSearchParams({
          'created[gte]': String(from),
          'created[lt]': String(from + 86_400),
          limit: '100',
        });
        for (const type of STATEMENT_EVENTS) params.append('types[]', type);
        if (after !== undefined) params.set('starting_after', after);
        const page = await call(eventPage, '/v1/events', params);
        for (const event of page.data) {
          const movement = movementOf(event.type, event.data.object);
          if (movement) found.push(movement);
        }
        after = page.data.at(-1)?.id;
        if (!page.has_more || after === undefined) return found;
      }
    },

    verifyWebhook(rawBody, header) {
      if (!verifyStripeSignature(webhookSecret, rawBody, header)) return null;
      try {
        const body: unknown = JSON.parse(rawBody);
        // Un message de test n'agit pas avec une clé de production, ni l'inverse.
        if (mode.safeParse(body).data?.livemode !== !isTest) return null;
        return readStripeEvent(body);
      } catch {
        return null;
      }
    },
  };
}

const SECRET_KEY = /^(sk|rk)_(test|live)_/;
const LIVE_KEY = /^(sk|rk)_live_/;

/**
 * `null` tant que la configuration Stripe est incomplète. Une clé de production
 * hors production arrête tout : elle débiterait de vraies cartes.
 */
export function stripeFromEnv(env: {
  readonly appEnv: string;
  readonly provider: string;
  readonly apiKey: string | undefined;
  readonly webhookSecret: string;
  /** Faux serveur des tests ; jamais lu dans l'environnement. */
  readonly baseUrl?: string | undefined;
}): Stripe | null {
  const key = env.apiKey ?? '';
  if (env.provider !== 'stripe' || !SECRET_KEY.test(key)) return null;
  if (!env.webhookSecret.startsWith('whsec_')) return null;
  if (env.appEnv !== 'production' && LIVE_KEY.test(key)) {
    throw new Error('Clé Stripe de production interdite hors production.');
  }
  return stripeClient({ secretKey: key, webhookSecret: env.webhookSecret, baseUrl: env.baseUrl });
}
