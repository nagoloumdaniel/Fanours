import { SALES_MODES } from '@fanours/domain';
import { REFERENCE_CURRENCY } from '@fanours/pricing';
import { z } from 'zod';
import { text } from '../../common/input.js';
import { locale } from '../catalog/contracts.js';
import { currency } from '../pricing/contracts.js';

export const SORTS = [
  'relevance',
  'newest',
  'price_asc',
  'price_desc',
  'availability',
  'position',
] as const;

const flag = z.enum(['true', 'false']).transform((value) => value === 'true');
const slug = text().min(1).max(120);
/** Montants en unités mineures. */
const price = z.coerce.number().int().min(0).max(1_000_000_000);

export const searchQuery = z.strictObject({
  locale: locale.default('fr-FR'),
  q: text().trim().max(80).optional(),
  category: z.union([slug.transform((value) => [value]), z.array(slug).max(10)]).optional(),
  salesMode: z.enum(SALES_MODES).optional(),
  featured: flag.optional(),
  inStock: flag.optional(),
  minPrice: price.optional(),
  maxPrice: price.optional(),
  currency: currency.default(REFERENCE_CURRENCY),
  sort: z.enum(SORTS).optional(),
  cursor: z.base64url().max(300).optional(),
  limit: z.coerce.number().int().min(1).max(48).default(24),
});
export type SearchQuery = z.infer<typeof searchQuery>;

const card = z.strictObject({
  id: z.uuid(),
  sku: z.string(),
  slug: z.string(),
  name: z.string(),
  shortDesc: z.string(),
  categoryId: z.uuid().nullable(),
  salesModes: z.array(z.enum(SALES_MODES)),
  moq: z.number().int(),
  isFeatured: z.boolean(),
  inStock: z.boolean(),
  imageKey: z.string().nullable(),
  /** Prix unitaire du premier palier (au minimum de commande) pour ce canal. */
  channel: z.enum(SALES_MODES),
  unitAmountMinor: z.number().int().nullable(),
  currency: z.string(),
});

export const searchOutput = z.strictObject({
  items: z.array(card),
  nextCursor: z.string().nullable(),
  total: z.number().int(),
  facets: z.strictObject({
    categories: z.array(
      z.strictObject({ slug: z.string(), name: z.string(), count: z.number().int() }),
    ),
    salesModes: z.array(z.strictObject({ value: z.enum(SALES_MODES), count: z.number().int() })),
  }),
});
