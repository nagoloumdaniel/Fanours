import {
  CALCULATION_MODES,
  CERTAINTY_LEVELS,
  RULE_SCOPES,
  RULE_TYPES,
  TAXABLE_BASES,
} from '@fanours/compliance';
import { SALES_MODES } from '@fanours/domain';
import { REFERENCE_CURRENCY } from '@fanours/pricing';
import { z } from 'zod';
import { productUpdate, variantUpdate } from '../catalog/contracts.js';
import { text } from '../../common/input.js';
import { locale } from '../catalog/contracts.js';
import { currency } from '../pricing/contracts.js';

export const country = z.string().regex(/^[A-Z]{2}$/);
const line = (max: number) => text().trim().min(1).max(max);
const bps = z.number().int().min(0).max(100_000).nullable().default(null);
const minor = z.number().int().min(0).max(1_000_000_000_000).nullable().default(null);
const instant = z.iso.datetime().nullable().default(null);

export const INCOTERMS = [
  'EXW',
  'FCA',
  'FOB',
  'CFR',
  'CIF',
  'CPT',
  'CIP',
  'DAP',
  'DPU',
  'DDP',
] as const;

const version = z.strictObject({
  validFrom: z.iso.datetime(),
  validTo: instant,
  calculationMode: z.enum(CALCULATION_MODES),
  taxableBase: z.enum(TAXABLE_BASES).default('goods'),
  rateBps: bps,
  rateLowBps: bps,
  rateHighBps: bps,
  amountMinor: minor,
  thresholdMinor: minor,
  currency: currency.nullable().default(null),
  certainty: z.enum(CERTAINTY_LEVELS),
  note: line(1000).nullable().default(null),
  sourceUrl: z.url({ protocol: /^https$/ }).max(500),
  sourceAuthority: line(200),
  sourceTitle: line(300),
  sourceConsultedAt: z.iso.date(),
  reviewDueAt: instant,
});
export type VersionInput = z.infer<typeof version>;

export const ruleChange = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('create_rule'),
    key: z.string().regex(/^[a-z0-9][a-z0-9_-]{2,79}$/),
    countryCode: country,
    ruleType: z.enum(RULE_TYPES),
    scope: z.enum(RULE_SCOPES),
    categoryId: z.uuid().nullable().default(null),
    productId: z.uuid().nullable().default(null),
    salesMode: z.enum(SALES_MODES).nullable().default(null),
    incoterm: z.enum(INCOTERMS).nullable().default(null),
    hsPrefix: z
      .string()
      .regex(/^\d{2,10}$/)
      .nullable()
      .default(null),
    priority: z.number().int().min(1).max(1000).default(100),
    version,
  }),
  z.strictObject({
    action: z.literal('add_version'),
    ruleId: z.uuid(),
    /** Dernière version lue par le demandeur : sinon la demande est périmée. */
    expectedVersion: z.number().int().min(1),
    version,
  }),
  z.strictObject({ action: z.literal('retire_rule'), ruleId: z.uuid() }),
]);
export type RuleChange = z.infer<typeof ruleChange>;

export const countryChange = z
  .strictObject({
    code: country,
    salesStatus: z.enum(['open', 'quote_only', 'blocked']),
    requiredRuleTypes: z
      .array(z.enum(['vat', 'duty']))
      .min(1)
      .max(2),
    incoterms: z.array(z.enum(INCOTERMS)).max(INCOTERMS.length).optional(),
    currencies: z.array(currency).max(20).optional(),
    restrictedCategories: z.array(z.uuid()).max(100).optional(),
    requiredDocuments: z.array(line(120)).max(20).optional(),
    taxIdRequired: z.boolean().optional(),
    /** Exigé pour bloquer un pays : il est conservé et audité. */
    reason: line(500).nullable().default(null),
    /** 0 pour un pays encore absent. */
    expectedRevision: z.number().int().min(0),
  })
  .refine((change) => change.salesStatus !== 'blocked' || change.reason !== null, {
    path: ['reason'],
  });
export type CountryChange = z.infer<typeof countryChange>;

export const alertUpdate = z.strictObject({
  status: z.enum(['in_progress', 'resolved', 'dismissed']),
});

export const productComplianceInput = z.strictObject({
  hsCodeProposed: z
    .string()
    .regex(/^\d{4,10}$/)
    .nullable()
    .default(null),
  hsCodeValidated: z
    .string()
    .regex(/^\d{4,10}$/)
    .nullable()
    .default(null),
  hsVersion: line(40).nullable().default(null),
  hsAuthority: line(200).nullable().default(null),
  originCountry: country,
  restrictedCountries: z.array(country).max(250).default([]),
  requiredDocuments: z.array(line(120)).max(20).default([]),
  notes: line(2000).nullable().default(null),
});

export const productChange = z.discriminatedUnion('target', [
  z.strictObject({
    target: z.literal('sheet'),
    productId: z.uuid(),
    input: productComplianceInput,
  }),
  // Minimum, multiple et canaux suivent le circuit des prix (`price-changes`), pas celui de la douane.
  z.strictObject({
    target: z.literal('product'),
    productId: z.uuid(),
    input: productUpdate.omit({ moq: true, orderMultiple: true, salesModes: true }),
  }),
  z.strictObject({
    target: z.literal('variant'),
    productId: z.uuid(),
    variantId: z.uuid(),
    input: variantUpdate.omit({ moq: true, orderMultiple: true }),
  }),
]);

export const estimateQuery = z.strictObject({
  locale: locale.default('fr-FR'),
  country,
  variantId: z.uuid(),
  channel: z.enum(SALES_MODES).default('wholesale'),
  currency: currency.default(REFERENCE_CURRENCY),
  quantity: z.coerce.number().int().min(1).max(1_000_000),
});

const amount = z.number().int().nullable();

export const estimateOutput = z.strictObject({
  country: z.string(),
  currency: z.string(),
  quantity: z.number().int(),
  goodsMinor: z.number().int(),
  status: z.enum(['confirmed', 'quote_only', 'blocked']),
  certainty: z.enum(CERTAINTY_LEVELS),
  reasons: z.array(z.string()),
  components: z.array(
    z.strictObject({
      type: z.enum(RULE_TYPES),
      certainty: z.enum(CERTAINTY_LEVELS),
      amountMinor: amount,
      lowMinor: amount,
      highMinor: amount,
    }),
  ),
  totalMinor: amount,
  lowMinor: amount,
  highMinor: amount,
  documents: z.array(z.string()),
  warnings: z.array(z.string()),
});
