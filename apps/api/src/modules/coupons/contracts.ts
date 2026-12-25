import { SALES_MODES } from '@fanours/domain';
import { REFERENCE_CURRENCY } from '@fanours/pricing';
import { z } from 'zod';
import { text } from '../../common/input.js';
import { currency } from '../../common/currency-code.js';

export const couponCode = text()
  .trim()
  .max(32)
  .transform((value) => value.toUpperCase())
  .pipe(z.string().regex(/^[A-Z0-9_-]{3,32}$/));

const amount = z.number().int().min(1).max(1_000_000_000);

const fields = {
  code: couponCode,
  kind: z.enum(['percent', 'fixed']),
  percentBps: z.number().int().min(1).max(10_000).nullable().default(null),
  amountMinor: amount.nullable().default(null),
  currency: currency.nullable().default(null),
  minAmountMinor: amount.nullable().default(null),
  startsAt: z.iso.datetime().nullable().default(null),
  endsAt: z.iso.datetime().nullable().default(null),
  maxRedemptions: z.number().int().min(1).max(1_000_000).nullable().default(null),
};

/** Créer ou modifier un coupon change un prix : même double contrôle que les paliers. */
export const couponChanges = [
  z.strictObject({ action: z.literal('create_coupon'), ...fields }),
  z.strictObject({
    action: z.literal('update_coupon'),
    couponId: z.uuid(),
    expectedRevision: z.number().int().min(1),
    isActive: z.boolean(),
    ...fields,
  }),
] as const;

export const couponList = z.strictObject({
  search: text().max(32).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const validateInput = z.strictObject({
  code: couponCode,
  currency: currency.default(REFERENCE_CURRENCY),
  channel: z.enum(SALES_MODES).default('wholesale'),
  // Des articles et des quantités, jamais un montant : le serveur calcule le sous-total.
  lines: z
    .array(
      z.strictObject({
        productId: z.uuid(),
        variantId: z.uuid(),
        quantity: z.number().int().min(1).max(1_000_000),
      }),
    )
    .min(1)
    .max(20),
});

export const COUPON_REFUSALS = ['invalid', 'below_minimum'] as const;

export const validateOutput = z.strictObject({
  valid: z.boolean(),
  reason: z.enum(COUPON_REFUSALS).nullable(),
  currency: z.string(),
  subtotalMinor: z.number().int(),
  discountMinor: z.number().int(),
});
