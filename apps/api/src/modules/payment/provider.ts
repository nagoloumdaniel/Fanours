// Le prestataire reste interchangeable. Aucune donnée de carte ne passe par ici.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { AppConfig } from '../../common/config.js';
import { hmac, safeEqual } from '../../common/crypto.js';

export const SIGNATURE_HEADER = 'x-payment-signature';
/** Au-delà, un message signé est tenu pour rejoué. */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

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

export interface PaymentProvider {
  readonly name: string;
  /** Aucun argent réel : bandeau à l'écran et mention sur les documents. */
  readonly isSandbox: boolean;
  createPayment(input: ChargeInput): Promise<{ reference: string }>;
  /** Page de paiement hébergée, chemin du site sans la langue. */
  checkoutPath(paymentId: string): string;
  refund(input: ChargeInput & { paymentReference: string }): Promise<{ reference: string }>;
  /** `null` : signature absente, fausse, périmée ou corps illisible. */
  verifyWebhook(rawBody: string, header: string | undefined): ProviderEvent | null;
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
    createPayment: (input) =>
      Promise.resolve({ reference: reference('sbx_pay', input.idempotencyKey) }),
    checkoutPath: (paymentId) => `paiement/${paymentId}`,
    refund: (input) => Promise.resolve({ reference: reference('sbx_ref', input.idempotencyKey) }),
    verifyWebhook: (rawBody, header) => verify(secret, rawBody, header),
  };
}

/** `null` : aucun prestataire branché, le paiement répond « indisponible ». */
export function providerFor(config: AppConfig): PaymentProvider | null {
  const local = config.appEnv === 'local' || config.appEnv === 'test';
  return local && ['sandbox', 'stub', 'e2e'].includes(config.paymentProvider)
    ? sandboxProvider(config.paymentWebhookSecret, config.appEnv)
    : null;
}
