import { ORDER_STATUSES, SALES_MODES } from '@fanours/domain';
import { z } from 'zod';
import { text } from '../../common/input.js';
import { locale } from '../catalog/contracts.js';
import { country } from '../compliance/contracts.js';
import { QUOTE_STATUSES } from '../quote/status.js';
import { couponCode } from '../coupons/contracts.js';
import { currency } from '../pricing/contracts.js';

/** Version des conditions affichées à l'acheteur, gardée avec la commande. */
export const TERMS_VERSION = 'draft-2026-12';

const line = (max: number) => text().trim().min(1).max(max);
const optional = (max: number) =>
  text()
    .trim()
    .max(max)
    .nullable()
    .default(null)
    .transform((value) => value || null);

export const address = z.strictObject({
  recipient: line(120),
  company: optional(120),
  line1: line(200),
  line2: optional(200),
  // Facultatif : beaucoup de pays desservis n'ont pas de code postal.
  postalCode: optional(20),
  city: line(100),
  region: optional(100),
  country,
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9 ().-]{6,30}$/),
});
export type Address = z.infer<typeof address>;

export const addressInput = address.extend({
  kind: z.enum(['shipping', 'billing']),
  isDefault: z.boolean().default(false),
});

export const checkoutQuery = z.strictObject({
  locale: locale.default('fr-FR'),
  display: currency.optional(),
});

export const quoteInput = z.strictObject({
  country,
  couponCode: couponCode.nullable().default(null),
});

export const orderInput = z.strictObject({
  idempotencyKey: z.uuid(),
  shippingAddress: address,
  /** `null` : identique à la livraison. */
  billingAddress: address.nullable().default(null),
  couponCode: couponCode.nullable().default(null),
  acceptTerms: z.literal(true),
  acknowledgeDeliveryCharges: z.boolean().default(false),
  /** Total affiché à l'acheteur : un écart refuse la commande. */
  expectedTotalMinor: z.number().int().min(0),
});
export type OrderInput = z.infer<typeof orderInput>;

export const quoteRequestInput = z.strictObject({
  idempotencyKey: z.uuid(),
  shippingAddress: address,
  billingAddress: address.nullable().default(null),
  note: optional(1000),
});
export type QuoteRequestInput = z.infer<typeof quoteRequestInput>;

const amount = z.number().int();

export const charge = z.strictObject({
  type: z.string(),
  certainty: z.string(),
  amountMinor: amount.nullable(),
  lowMinor: amount.nullable(),
  highMinor: amount.nullable(),
});

export const checkoutQuote = z.strictObject({
  status: z.enum(['orderable', 'quote_only', 'blocked']),
  reasons: z.array(z.string()),
  currency: z.string(),
  subtotalMinor: amount,
  discountMinor: amount,
  coupon: z.enum(['applied', 'invalid']).nullable(),
  shipping: z
    .strictObject({
      amountMinor: amount,
      incoterm: z.enum(['DAP', 'DDP']),
      minDays: amount,
      maxDays: amount,
    })
    .nullable(),
  charges: z.array(charge),
  /** Droits et taxes encaissés par Fanours (DDP). */
  chargesCollectedMinor: amount,
  /** Droits et taxes à payer au transporteur à l'arrivée (DAP). */
  dueOnDeliveryMinor: amount,
  /** Montant à payer à Fanours ; `null` sans total ferme. */
  totalMinor: amount.nullable(),
  display: z.strictObject({ currency: z.string(), totalMinor: amount }).nullable(),
  documents: z.array(z.string()),
  warnings: z.array(z.string()),
});
export type CheckoutQuote = z.infer<typeof checkoutQuote>;

export const countryList = z.strictObject({ countries: z.array(z.string()) });

export const created = z.strictObject({ id: z.uuid(), number: z.string() });

const orderSummary = z.strictObject({
  id: z.uuid(),
  number: z.string(),
  status: z.enum(ORDER_STATUSES),
  currency: z.string(),
  totalMinor: amount,
  createdAt: z.iso.datetime(),
});
export const orderList = z.strictObject({ orders: z.array(orderSummary) });

export const orderDetail = orderSummary.extend({
  salesMode: z.enum(SALES_MODES),
  incoterm: z.string(),
  lines: z.array(
    z.strictObject({
      sku: z.string(),
      name: z.string(),
      quantity: amount,
      unitAmountMinor: amount,
      totalAmountMinor: amount,
    }),
  ),
  subtotalMinor: amount,
  discountMinor: amount,
  shippingMinor: amount,
  chargesCollectedMinor: amount,
  dueOnDeliveryMinor: amount,
  delivery: z.strictObject({ minDays: amount, maxDays: amount }),
  documents: z.array(z.string()),
  shippingAddress: address,
  billingAddress: address,
  holdExpiresAt: z.iso.datetime(),
  events: z.array(z.strictObject({ status: z.enum(ORDER_STATUSES), at: z.iso.datetime() })),
});

export const quoteRequestList = z.strictObject({
  requests: z.array(
    z.strictObject({
      id: z.uuid(),
      number: z.string(),
      status: z.enum(QUOTE_STATUSES),
      country: z.string(),
      createdAt: z.iso.datetime(),
      items: amount,
    }),
  ),
});
