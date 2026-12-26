import { MAX_CART_LINES, MAX_LINE_QUANTITY, SALES_MODES } from '@fanours/domain';
import { z } from 'zod';
import { text } from '../../common/input.js';
import { checkoutQuote } from '../checkout/contracts.js';
import { QUOTE_STATUSES } from './status.js';

const line = (max: number) => text().trim().min(1).max(max);
const amount = z.number().int();

export const revisionInput = z.strictObject({
  lines: z
    .array(
      z.strictObject({
        variantId: z.uuid(),
        quantity: amount.min(1).max(MAX_LINE_QUANTITY),
        unitAmountMinor: amount.min(1).max(1_000_000_000),
      }),
    )
    .min(1)
    .max(MAX_CART_LINES),
  shippingMinor: amount.min(0).max(1_000_000_000),
  incoterm: z.enum(['DAP', 'DDP']),
  paymentTerms: line(500),
  minDays: amount.min(0).max(365),
  maxDays: amount.min(0).max(365),
  validUntil: z.iso.datetime(),
  /** Ce que cette version change, montré à l'acheteur. */
  reason: line(500),
});
export type RevisionInput = z.infer<typeof revisionInput>;

export const acceptInput = z.strictObject({
  revisionNo: amount.min(1),
  acceptTerms: z.literal(true),
  acknowledgeDeliveryCharges: z.boolean().default(false),
});
export type AcceptInput = z.infer<typeof acceptInput>;

export const messageInput = z.strictObject({ body: line(2000) });
export const staffMessageInput = messageInput.extend({ internal: z.boolean().default(false) });

const offerLine = z.strictObject({
  variantId: z.uuid(),
  productId: z.uuid(),
  sku: z.string(),
  name: z.string(),
  quantity: amount,
  unitAmountMinor: amount,
  totalAmountMinor: amount,
});

/** Ce qui est figé dans `quote_revision.content`. */
export const revisionContent = z.strictObject({
  lines: z.array(offerLine),
  paymentTerms: z.string(),
  quote: checkoutQuote,
  /** Versions de règles derrière chaque montant : jamais envoyé à l'écran. */
  charges: z.array(z.unknown()),
  computedAt: z.iso.datetime(),
});
export type RevisionContent = z.infer<typeof revisionContent>;

const revision = z.strictObject({
  revisionNo: amount,
  sent: z.boolean(),
  sentAt: z.iso.datetime().nullable(),
  validUntil: z.iso.datetime(),
  reason: z.string(),
  currency: z.string(),
  lines: z.array(offerLine),
  subtotalMinor: amount,
  shippingMinor: amount,
  incoterm: z.string(),
  minDays: amount,
  maxDays: amount,
  charges: checkoutQuote.shape.charges,
  chargesCollectedMinor: amount,
  dueOnDeliveryMinor: amount,
  totalMinor: amount,
  paymentTerms: z.string(),
  documents: z.array(z.string()),
  warnings: z.array(z.string()),
});

export const detail = z.strictObject({
  id: z.uuid(),
  orderId: z.uuid().nullable(),
  number: z.string(),
  status: z.enum(QUOTE_STATUSES),
  country: z.string(),
  currency: z.string(),
  createdAt: z.iso.datetime(),
  salesMode: z.enum(SALES_MODES),
  note: z.string().nullable(),
  requested: z.array(
    z.strictObject({
      variantId: z.uuid(),
      sku: z.string(),
      name: z.string(),
      quantity: amount,
    }),
  ),
  revisions: z.array(revision),
  messages: z.array(
    z.strictObject({
      body: z.string(),
      fromTeam: z.boolean(),
      internal: z.boolean(),
      at: z.iso.datetime(),
    }),
  ),
});
