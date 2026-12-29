// Le prestataire reste interchangeable. Aucune donnée de carte ne passe par ici.
import { createHash } from 'node:crypto';
import type { Locale } from '@fanours/i18n';
import { localeToRoute } from '@fanours/i18n';
import {
  SIGNATURE_TOLERANCE_SECONDS,
  STRIPE_CURRENCIES,
  STRIPE_SIGNATURE_HEADER,
  stripeFromEnv,
  type Stripe,
  type StripeMovement,
} from '@fanours/payment';
import { z } from 'zod';
import type { AppConfig } from '../../common/config.js';
import { hmac, safeEqual } from '../../common/crypto.js';
import { ApiError } from '../../common/errors.js';

export const SIGNATURE_HEADER = 'x-payment-signature';
export { SIGNATURE_TOLERANCE_SECONDS };
/** La page de Stripe reste ouverte après l'échéance : 30 minutes est son minimum. */
const PAGE_SECONDS_AFTER_DEADLINE = 31 * 60;

export const providerEvent = z.object({
  id: z.string().min(1).max(200),
  type: z.enum([
    'payment.processing',
    'payment.succeeded',
    'payment.failed',
    'refund.succeeded',
    'refund.failed',
  ]),
  data: z.object({
    /** Référence du paiement ou du remboursement chez le prestataire. */
    reference: z.string().min(1).max(200),
    amountMinor: z.number().int().positive(),
    currency: z.string().regex(/^[A-Z]{3}$/),
  }),
});
export type ProviderEvent = z.infer<typeof providerEvent>;

export interface ChargeInput {
  readonly idempotencyKey: string;
  readonly amountMinor: number;
  readonly currency: string;
}

export interface CheckoutInput extends ChargeInput {
  readonly orderId: string;
  readonly orderNumber: string;
  /** Échéance de la commande impayée. */
  readonly payBy: Date;
  readonly locale: Locale | undefined;
}

export interface PaymentProvider {
  readonly name: string;
  /** Issue simulée sur place : local et test seulement. */
  readonly isSandbox: boolean;
  /** Aucun argent réel : bandeau à l'écran et mention sur les documents. */
  readonly isTest: boolean;
  readonly signatureHeader: string;
  createPayment(input: CheckoutInput): Promise<{ reference: string }>;
  /**
   * Où payer : `path`, chemin du site sans la langue ; `url`, page hébergée par le
   * prestataire. Sans `url` quand cette page est fermée.
   */
  checkout(
    paymentId: string,
    reference: string,
    orderId: string,
  ): Promise<{ path: string; url?: string }>;
  /** Ferme la page d'un essai abandonné. `paid` : elle a déjà abouti. */
  close(reference: string): Promise<'closed' | 'paid'>;
  refund(input: ChargeInput & { paymentReference: string }): Promise<{ reference: string }>;
  /** `null` : signature absente, fausse, périmée ou corps illisible. */
  verifyWebhook(rawBody: string, header: string | undefined): ProviderEvent | 'ignored' | null;
  /** Relevé du prestataire pour un jour. Vide : seuls ses messages signés existent. */
  statement(day: string): Promise<readonly StripeMovement[]>;
}

export function sign(secret: string, rawBody: string, timestamp: number): string {
  return `t=${timestamp},v1=${hmac(secret, `${timestamp}.${rawBody}`)}`;
}

/** Signature d'un message reçu, horodatage borné : commune aux prestataires. */
export function isSigned(
  secret: string,
  rawBody: string,
  header: string | undefined,
  nowSeconds = Math.floor(Date.now() / 1000),
): boolean {
  const match = /^t=(\d{1,12}),v1=[0-9a-f]+$/.exec(header ?? '');
  if (!match) return false;
  const timestamp = Number(match[1]);
  if (Math.abs(nowSeconds - timestamp) > SIGNATURE_TOLERANCE_SECONDS) return false;
  return safeEqual(header!, sign(secret, rawBody, timestamp));
}

export function verify(
  secret: string,
  rawBody: string,
  header: string | undefined,
  nowSeconds?: number,
): ProviderEvent | null {
  if (!isSigned(secret, rawBody, header, nowSeconds)) return null;
  try {
    return providerEvent.parse(JSON.parse(rawBody));
  } catch {
    return null;
  }
}

const reference = (prefix: string, key: string) =>
  `${prefix}_${createHash('sha256').update(key).digest('hex').slice(0, 32)}`;

/**
 * Bac à sable : aucun réseau, aucun argent. Le résultat revient par un message
 * signé, comme d'un vrai prestataire. Construit en local et en test seulement.
 */
export function sandboxProvider(secret: string, appEnv: AppConfig['appEnv']): PaymentProvider {
  if (appEnv !== 'local' && appEnv !== 'test') {
    throw new Error('Bac à sable de paiement interdit hors local et test.');
  }
  return {
    name: 'sandbox',
    isSandbox: true,
    isTest: true,
    signatureHeader: SIGNATURE_HEADER,
    createPayment: (input) =>
      Promise.resolve({ reference: reference('sbx_pay', input.idempotencyKey) }),
    checkout: (paymentId) => Promise.resolve({ path: `paiement/${paymentId}` }),
    close: () => Promise.resolve('closed'),
    refund: (input) => Promise.resolve({ reference: reference('sbx_ref', input.idempotencyKey) }),
    verifyWebhook: (rawBody, header) => verify(secret, rawBody, header),
    statement: () => Promise.resolve([]),
  };
}

/** Page de paiement hébergée par Stripe. Le résultat ne vient que de ses messages signés. */
export function stripeProvider(stripe: Stripe, appBaseUrl: string): PaymentProvider {
  const result = (orderId: string) => `commandes/${orderId}/paiement`;
  return {
    name: 'stripe',
    isSandbox: false,
    isTest: stripe.isTest,
    signatureHeader: STRIPE_SIGNATURE_HEADER,
    async createPayment(input) {
      // Refus avant tout appel : jamais de conversion.
      if (!STRIPE_CURRENCIES.has(input.currency)) throw new ApiError('currency_unsupported');
      const prefix = input.locale ? `/${localeToRoute(input.locale)}` : '';
      const page = (path: string) => new URL(`${prefix}/${path}`, appBaseUrl).href;
      return stripe.createSession({
        idempotencyKey: input.idempotencyKey,
        orderId: input.orderId,
        label: `Fanours ${input.orderNumber}`,
        amountMinor: input.amountMinor,
        currency: input.currency,
        successUrl: page(result(input.orderId)),
        cancelUrl: page(`commandes/${input.orderId}`),
        expiresAt: Math.floor(input.payBy.getTime() / 1000) + PAGE_SECONDS_AFTER_DEADLINE,
        locale: input.locale
          ? ({ 'fr-FR': 'fr', en: 'en', 'zh-CN': 'zh' } as const)[input.locale]
          : 'auto',
      });
    },
    async checkout(_paymentId, reference, orderId) {
      const url = await stripe.pageUrl(reference);
      return { path: result(orderId), ...(url === null ? {} : { url }) };
    },
    close: (reference) => stripe.closeSession(reference),
    refund: (input) =>
      stripe.refund({
        session: input.paymentReference,
        refundId: input.idempotencyKey,
        amountMinor: input.amountMinor,
      }),
    verifyWebhook: (rawBody, header) => stripe.verifyWebhook(rawBody, header),
    statement: (day) => stripe.movements(day),
  };
}

/** `null` : aucun prestataire branché, le paiement répond « indisponible ». */
export function providerFor(config: AppConfig): PaymentProvider | null {
  const local = config.appEnv === 'local' || config.appEnv === 'test';
  if (local && ['sandbox', 'stub', 'e2e'].includes(config.paymentProvider)) {
    return sandboxProvider(config.paymentWebhookSecret, config.appEnv);
  }
  const stripe = stripeFromEnv({
    appEnv: config.appEnv,
    provider: config.paymentProvider,
    apiKey: config.paymentApiKey,
    webhookSecret: config.paymentWebhookSecret,
    baseUrl: config.stripeApiUrl,
  });
  return stripe ? stripeProvider(stripe, config.appBaseUrl) : null;
}
