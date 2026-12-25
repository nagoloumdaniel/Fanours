import { MAX_LINE_QUANTITY, SALES_MODES } from '@fanours/domain';
import { z } from 'zod';
import { locale } from '../catalog/contracts.js';
import { currency } from '../pricing/contracts.js';

const quantity = z.number().int().min(1).max(MAX_LINE_QUANTITY);

export const cartQuery = z.strictObject({
  locale: locale.default('fr-FR'),
  display: currency.optional(),
});
export const addLine = z.strictObject({
  variantId: z.uuid(),
  quantity,
  salesMode: z.enum(SALES_MODES).default('wholesale'),
});
export const updateLine = z.strictObject({ quantity });

export const LINE_ISSUES = [
  'unavailable',
  'sales_mode_disabled',
  'below_moq',
  'not_a_multiple',
  'invalid_quantity',
  'no_price',
  'insufficient_stock',
] as const;
export type LineIssue = (typeof LINE_ISSUES)[number];

export const CART_NOTICES = ['quantity_adjusted', 'merged'] as const;
export type CartNotice = (typeof CART_NOTICES)[number];

const amount = z.number().int().nullable();

export const cartLine = z.strictObject({
  id: z.uuid(),
  productId: z.uuid(),
  variantId: z.uuid(),
  sku: z.string(),
  slug: z.string(),
  name: z.string(),
  quantity: z.number().int(),
  unitAmountMinor: amount,
  totalAmountMinor: amount,
  moq: z.number().int(),
  orderMultiple: z.number().int(),
  issue: z.enum(LINE_ISSUES).nullable(),
  priceChanged: z.boolean(),
});

export const cartOutput = z.strictObject({
  salesMode: z.enum(SALES_MODES),
  currency: z.string(),
  lines: z.array(cartLine),
  subtotalMinor: z.number().int(),
  /** Conversion indicative ; le débit reste dans `currency`. */
  display: z.strictObject({ currency: z.string(), subtotalMinor: z.number().int() }).nullable(),
  checkoutReady: z.boolean(),
  notices: z.array(z.enum(CART_NOTICES)),
});
export type CartView = z.infer<typeof cartOutput>;
