import { ORDER_STATUSES } from '@fanours/domain';
import { SUPPORTED_LOCALES } from '@fanours/i18n';
import { z } from 'zod';

const amount = z.number().int();
const at = z.iso.datetime();

/** Langue de la page de paiement et de l'adresse de retour. */
export const initiationInput = z.strictObject({ locale: z.enum(SUPPORTED_LOCALES).optional() });

export const initiation = z.strictObject({
  paymentId: z.uuid(),
  /** Page du site, sans la langue. */
  path: z.string(),
  /** Page hébergée par le prestataire : prioritaire sur `path`. */
  url: z.string().optional(),
  sandbox: z.boolean(),
});

export const paymentStatus = z.strictObject({
  orderId: z.uuid(),
  orderNumber: z.string(),
  orderStatus: z.enum(ORDER_STATUSES),
  currency: z.string(),
  totalMinor: amount,
  refundedMinor: amount,
  sandbox: z.boolean(),
  testMode: z.boolean(),
  payable: z.boolean(),
  retryable: z.boolean(),
  payment: z
    .strictObject({
      id: z.uuid(),
      status: z.enum([
        'pending',
        'processing',
        'succeeded',
        'failed',
        'expired',
        'partially_refunded',
        'refunded',
        'disputed',
      ]),
      amountMinor: amount,
      createdAt: at,
    })
    .nullable(),
  refunds: z.array(
    z.strictObject({
      status: z.enum(['pending', 'succeeded', 'failed', 'cancelled']),
      amountMinor: amount,
      createdAt: at,
    }),
  ),
});

export const sandboxPayment = z.strictObject({
  id: z.uuid(),
  orderId: z.uuid(),
  orderNumber: z.string(),
  status: z.string(),
  currency: z.string(),
  amountMinor: amount,
});

export const sandboxInput = z.strictObject({
  outcome: z.enum(['succeed', 'fail', 'processing']),
});

export const invoiceList = z.strictObject({
  invoices: z.array(
    z.strictObject({
      id: z.uuid(),
      number: z.string(),
      type: z.enum(['receipt', 'credit_note']),
      orderId: z.uuid(),
      orderNumber: z.string(),
      currency: z.string(),
      totalMinor: amount,
      issuedAt: at,
    }),
  ),
});

export const link = z.strictObject({ url: z.string() });

export const webhookAck = z.strictObject({ received: z.literal(true), duplicate: z.boolean() });
