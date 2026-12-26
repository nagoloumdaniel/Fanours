// Le transporteur reste interchangeable. Les tarifs ne viennent pas de lui : ils sont
// des données (`shipping_rate`).
import { createHash } from 'node:crypto';
import { SHIPMENT_STATUSES } from '@fanours/domain';
import { z } from 'zod';
import type { AppConfig } from '../../common/config.js';
import { isSigned } from '../payment/provider.js';

export const CARRIER_SIGNATURE_HEADER = 'x-shipping-signature';

export const trackingEventInput = z.strictObject({
  id: z.string().min(1).max(200),
  trackingNumber: z.string().min(1).max(100),
  status: z.enum(SHIPMENT_STATUSES),
  occurredAt: z.iso.datetime(),
  location: z.string().max(200).optional(),
});
export type CarrierEvent = z.infer<typeof trackingEventInput>;

export interface ShippingProvider {
  readonly name: string;
  /** Aucun colis réel : mention à l'écran et sur les documents. */
  readonly isSandbox: boolean;
  /** Même référence, même envoi : un appel rejoué n'en crée pas un second. */
  createShipment(input: { reference: string }): Promise<{ trackingNumber: string }>;
  /** `null` : signature absente, fausse, périmée ou corps illisible. */
  verifyWebhook(rawBody: string, header: string | undefined): CarrierEvent | null;
}

/** Bac à sable : aucun réseau, aucun colis. Construit en local et en test seulement. */
export function sandboxCarrier(secret: string, appEnv: AppConfig['appEnv']): ShippingProvider {
  if (appEnv !== 'local' && appEnv !== 'test') {
    throw new Error('Bac à sable de transport interdit hors local et test.');
  }
  return {
    name: 'sandbox',
    isSandbox: true,
    createShipment: ({ reference }) => {
      const digest = createHash('sha256').update(reference).digest('hex');
      return Promise.resolve({ trackingNumber: `SBX${digest.slice(0, 16).toUpperCase()}` });
    },
    verifyWebhook: (rawBody, header) => {
      if (!isSigned(secret, rawBody, header)) return null;
      try {
        return trackingEventInput.parse(JSON.parse(rawBody));
      } catch {
        return null;
      }
    },
  };
}

/** `null` : aucun transporteur branché, l'expédition répond « indisponible ». */
export function shippingProviderFor(
  config: Pick<AppConfig, 'appEnv' | 'shippingProvider' | 'shippingWebhookSecret'>,
): ShippingProvider | null {
  const local = config.appEnv === 'local' || config.appEnv === 'test';
  return local && ['sandbox', 'stub', 'e2e'].includes(config.shippingProvider)
    ? sandboxCarrier(config.shippingWebhookSecret, config.appEnv)
    : null;
}
