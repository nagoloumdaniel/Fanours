import { SALES_MODES } from '@fanours/domain';
import { z } from 'zod';
import { text } from '../../common/input.js';

export const LOCALES = ['fr-FR', 'en', 'zh-CN'] as const;
export const locale = z.enum(LOCALES);
export type CatalogLocale = z.infer<typeof locale>;

export const PRODUCT_STATUSES = [
  'draft',
  'in_review',
  'published',
  'suspended',
  'archived',
] as const;

const line = (max: number) => text().trim().min(1).max(max);
const slug = z
  .string()
  .max(120)
  .regex(/^[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*$/u)
  .refine((value) => value === value.toLowerCase(), 'minuscules');
/** Clé d'objet, jamais une URL : le stockage choisit l'hôte. */
const storageKey = z
  .string()
  .max(200)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*(?:[/.][A-Za-z0-9_-]+)*$/);
const sku = z.string().regex(/^[A-Z0-9][A-Z0-9_-]{1,63}$/);
const country = z.string().regex(/^[A-Z]{2}$/);
const count = z.number().int().min(1).max(1_000_000);
const rank = z.number().int().min(0).max(1_000_000);

export const idParam = z.uuid();
export const localeQuery = z.strictObject({ locale: locale.default('fr-FR') });

const categoryTranslation = z.strictObject({
  name: line(120),
  slug,
  description: text().max(1000).default(''),
});

const categoryFields = z.strictObject({
  parentId: z.uuid().nullable(),
  position: rank,
  imageKey: storageKey.nullable(),
  isActive: z.boolean(),
  translations: z.partialRecord(locale, categoryTranslation),
});
export const categoryCreate = categoryFields.partial().required({ translations: true });
export const categoryUpdate = categoryFields.partial();

const productFields = z.strictObject({
  sku,
  salesModes: z.array(z.enum(SALES_MODES)).min(1).max(2),
  moq: count,
  orderMultiple: count,
  categoryId: z.uuid().nullable(),
  isFeatured: z.boolean(),
  position: rank,
  originCountry: country,
  hsCode: z
    .string()
    .regex(/^\d{4,12}$/)
    .nullable(),
  netWeightG: count,
  grossWeightG: count,
  lengthMm: count,
  widthMm: count,
  heightMm: count,
  prepDelayMinDays: rank,
  prepDelayMaxDays: rank,
  restockLeadDays: rank,
  requiredDocuments: z.array(line(60)).max(10),
});
export const productCreate = productFields.partial({
  categoryId: true,
  isFeatured: true,
  position: true,
  hsCode: true,
  prepDelayMinDays: true,
  prepDelayMaxDays: true,
  restockLeadDays: true,
  requiredDocuments: true,
});
export const productUpdate = productFields.partial();

export const productTranslationInput = z.strictObject({
  name: line(160),
  slug,
  shortDesc: text().max(300).default(''),
  // Une langue par requête : reste sous la limite de 16 ko, chinois compris.
  description: text().max(4000).default(''),
  seoTitle: line(70).nullable().default(null),
  seoDesc: line(170).nullable().default(null),
});

const variantFields = z.strictObject({
  sku,
  attributes: z.record(line(40), line(80)),
  barcode: line(64).nullable(),
  weightG: count.nullable(),
  moq: count.nullable(),
  orderMultiple: count.nullable(),
  isActive: z.boolean(),
});
export const variantCreate = variantFields.partial().required({ sku: true });
export const variantUpdate = variantFields.partial();

export const mediaCreate = z.strictObject({
  storageKey,
  variantId: z.uuid().nullable().default(null),
  mediaType: z.enum(['image', 'video']).default('image'),
  position: rank.default(0),
  alt: z.partialRecord(locale, line(160)),
  width: count.nullable().default(null),
  height: count.nullable().default(null),
});

export const statusInput = z.strictObject({ status: z.enum(PRODUCT_STATUSES) });

export const adminListQuery = z.strictObject({
  status: z.enum(PRODUCT_STATUSES).optional(),
  /** Début de SKU ou partie du nom français. */
  q: line(80).optional(),
  categoryId: z.uuid().optional(),
  after: sku.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

/** Chemin interne seulement ; la base applique la même règle. */
const linkPath = z
  .string()
  .max(200)
  .regex(/^\/([A-Za-z0-9_-][A-Za-z0-9_/?=&.%-]*)?$/);
const slideFields = z.strictObject({
  imageKey: storageKey,
  linkPath,
  position: rank,
  isActive: z.boolean(),
  startsAt: z.iso.datetime().nullable(),
  endsAt: z.iso.datetime().nullable(),
  translations: z.partialRecord(locale, z.strictObject({ title: line(100), ctaLabel: line(40) })),
});
export const slideCreate = slideFields
  .partial()
  .required({ imageKey: true, linkPath: true, translations: true });
export const slideUpdate = slideFields.partial();

export const idOutput = z.strictObject({ id: z.uuid() });

const categoryNode = z.strictObject({
  id: z.uuid(),
  parentId: z.uuid().nullable(),
  name: z.string(),
  slug: z.string(),
  description: z.string(),
  imageKey: z.string().nullable(),
});
export const categoriesOutput = z.strictObject({ categories: z.array(categoryNode) });
export const categoryOutput = categoryNode.extend({ children: z.array(categoryNode) });

export const slidesOutput = z.strictObject({
  slides: z.array(
    z.strictObject({
      id: z.uuid(),
      title: z.string(),
      ctaLabel: z.string(),
      linkPath: z.string(),
      imageKey: z.string(),
    }),
  ),
});

export const productOutput = z.strictObject({
  id: z.uuid(),
  sku: z.string(),
  name: z.string(),
  shortDesc: z.string(),
  description: z.string(),
  seoTitle: z.string().nullable(),
  seoDesc: z.string().nullable(),
  categoryId: z.uuid().nullable(),
  salesModes: z.array(z.enum(SALES_MODES)),
  moq: z.number().int(),
  orderMultiple: z.number().int(),
  originCountry: z.string(),
  grossWeightG: z.number().int(),
  dimensionsMm: z.strictObject({ length: z.number(), width: z.number(), height: z.number() }),
  prepDelayDays: z.strictObject({ min: z.number(), max: z.number() }),
  slugs: z.partialRecord(locale, z.string()),
  variants: z.array(
    z.strictObject({
      id: z.uuid(),
      sku: z.string(),
      attributes: z.record(z.string(), z.string()),
      moq: z.number().int().nullable(),
      orderMultiple: z.number().int().nullable(),
      // Un booléen : ni quantité ni effet de rareté.
      inStock: z.boolean(),
    }),
  ),
  media: z.array(
    z.strictObject({
      storageKey: z.string(),
      variantId: z.uuid().nullable(),
      mediaType: z.string(),
      alt: z.string(),
      width: z.number().nullable(),
      height: z.number().nullable(),
    }),
  ),
  related: z.array(z.strictObject({ slug: z.string(), name: z.string() })),
});
