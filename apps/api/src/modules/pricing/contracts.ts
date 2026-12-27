import { SALES_MODES } from '@fanours/domain';
import { REFERENCE_CURRENCY } from '@fanours/pricing';
import { z } from 'zod';
import { priceGroup } from '../../common/price-group.js';
import { couponChanges } from '../coupons/contracts.js';
import { locale } from '../catalog/contracts.js';

import { currency } from '../../common/currency-code.js';

export { currency };
const quantity = z.number().int().min(1).max(1_000_000);
const amount = z.number().int().min(1).max(1_000_000_000);

export const quoteQuery = z.strictObject({
  locale: locale.default('fr-FR'),
  variantId: z.uuid(),
  channel: z.enum(SALES_MODES).default('wholesale'),
  currency: currency.default(REFERENCE_CURRENCY),
  quantity: z.coerce.number().int().min(1).max(1_000_000),
  display: currency.optional(),
});

export const quoteOutput = z.strictObject({
  allowed: z.boolean(),
  reason: z
    .enum(['invalid_quantity', 'sales_mode_disabled', 'below_moq', 'not_a_multiple', 'no_price'])
    .nullable(),
  nextValidQuantity: z.number().int(),
  currency: z.string(),
  unitAmountMinor: z.number().int().nullable(),
  totalAmountMinor: z.number().int().nullable(),
  /** Conversion indicative ; le débit reste dans `currency`. */
  display: z.strictObject({ currency: z.string(), totalMinor: z.number().int() }).nullable(),
});

const tier = z.strictObject({
  minQty: quantity,
  maxQty: quantity.nullable(),
  unitAmountMinor: amount,
});

const scope = { productId: z.uuid(), variantId: z.uuid().nullable() };

export const priceChange = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('replace_tiers'),
    ...scope,
    /** Grille en vigueur à la demande : posée par le serveur, jamais reprise du navigateur. */
    expectedTierIds: z.array(z.uuid()).max(100).optional(),
    channel: z.enum(SALES_MODES),
    currency,
    tiers: z
      .array(tier)
      .min(1)
      .max(10)
      .refine(
        (tiers) =>
          tiers.every((t, i) => {
            const next = tiers[i + 1];
            if (t.maxQty !== null && t.maxQty < t.minQty) return false;
            return next === undefined || (t.maxQty !== null && next.minQty > t.maxQty);
          }),
        'paliers croissants et disjoints',
      ),
  }),
  z
    .strictObject({
      action: z.literal('customer_rule'),
      ...scope,
      /** Exactement une cible : un client, ou un groupe tarifaire. */
      customerId: z.uuid().nullable().default(null),
      priceGroup: priceGroup.nullable().default(null),
      currency,
      minQty: quantity,
      unitAmountMinor: amount.nullable(),
      discountBps: z.number().int().min(1).max(9999).nullable(),
      priority: z.number().int().min(1).max(9),
      validTo: z.iso.datetime().nullable(),
    })
    .refine((rule) => (rule.unitAmountMinor === null) !== (rule.discountBps === null))
    .refine((rule) => (rule.customerId === null) !== (rule.priceGroup === null)),
  z.strictObject({ action: z.literal('end_customer_rule'), ruleId: z.uuid() }),
  z
    .strictObject({
      action: z.literal('set_order_minimum'),
      ...scope,
      /** `null` sur une variante : elle reprend la valeur du produit. */
      moq: quantity.nullable(),
      orderMultiple: quantity.nullable(),
      /** Produit seulement : la vente au détail contourne le minimum. */
      salesModes: z.array(z.enum(SALES_MODES)).min(1).max(2).optional(),
      /** Valeurs à la demande : posées par le serveur, jamais reprises du navigateur. */
      expected: z
        .strictObject({
          moq: quantity.nullable(),
          orderMultiple: quantity.nullable(),
          /** Pour une variante : les valeurs du produit, dont elle hérite. */
          productMoq: quantity.optional(),
          productOrderMultiple: quantity.optional(),
          salesModes: z.array(z.string()).optional(),
        })
        .optional(),
    })
    .refine((c) => c.variantId !== null || (c.moq !== null && c.orderMultiple !== null))
    .refine((c) => c.variantId === null || c.salesModes === undefined),
  ...couponChanges,
]);
export type PriceChange = z.infer<typeof priceChange>;

export const publicTiersOutput = z.strictObject({
  currency: z.string(),
  tiers: z.array(
    z.strictObject({
      variantId: z.uuid().nullable(),
      channel: z.enum(SALES_MODES),
      minQty: z.number().int(),
      maxQty: z.number().int().nullable(),
      unitAmountMinor: z.number().int(),
    }),
  ),
});
