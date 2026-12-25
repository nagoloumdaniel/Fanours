// Miroir typé des migrations 0016 à 0018, qui restent la source de vérité.
import {
  boolean,
  char,
  date,
  integer,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

const id = () => uuid('id').primaryKey().defaultRandom();
const at = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => at('created_at').notNull().defaultNow();
const money = (name: string) => numeric(name, { precision: 18, scale: 4 });

export const tradeCountry = pgTable('trade_country', {
  code: char('code', { length: 2 }).primaryKey(),
  salesStatus: text('sales_status').notNull().default('quote_only'),
  requiredRuleTypes: text('required_rule_types').array().notNull().default(['vat', 'duty']),
  revision: integer('revision').notNull().default(1),
  approvalId: uuid('approval_id'),
  updatedAt: at('updated_at').notNull().defaultNow(),
  incoterms: text('incoterms').array().notNull().default(['DAP']),
  currencies: text('currencies').array().notNull().default([]),
  restrictedCategories: uuid('restricted_categories').array().notNull().default([]),
  requiredDocuments: text('required_documents').array().notNull().default([]),
  taxIdRequired: boolean('tax_id_required').notNull().default(false),
  statusReason: text('status_reason'),
});

export const countryRegistry = pgTable('country_registry', {
  code: char('code', { length: 2 }).primaryKey(),
  region: text('region').notNull(),
});

export const tradeRule = pgTable('trade_rule', {
  id: id(),
  key: text('key').notNull(),
  countryCode: char('country_code', { length: 2 }).notNull(),
  ruleType: text('rule_type').notNull(),
  scope: text('scope').notNull(),
  categoryId: uuid('category_id'),
  productId: uuid('product_id'),
  hsPrefix: text('hs_prefix'),
  salesMode: text('sales_mode'),
  incoterm: text('incoterm'),
  priority: integer('priority').notNull().default(100),
  isActive: boolean('is_active').notNull().default(true),
  approvalId: uuid('approval_id'),
  closedApprovalId: uuid('closed_approval_id'),
  createdAt: createdAt(),
});

export const tradeRuleVersion = pgTable('trade_rule_version', {
  id: id(),
  tradeRuleId: uuid('trade_rule_id').notNull(),
  versionNo: integer('version_no').notNull(),
  validFrom: at('valid_from').notNull(),
  validTo: at('valid_to'),
  calculationMode: text('calculation_mode').notNull(),
  taxableBase: text('taxable_base').notNull().default('goods'),
  rateBps: integer('rate_bps'),
  rateLowBps: integer('rate_low_bps'),
  rateHighBps: integer('rate_high_bps'),
  amount: money('amount'),
  thresholdAmount: money('threshold_amount'),
  currency: char('currency', { length: 3 }),
  certainty: text('certainty').notNull().default('incomplete'),
  note: text('note'),
  sourceUrl: text('source_url').notNull(),
  sourceAuthority: text('source_authority').notNull(),
  sourceTitle: text('source_title').notNull(),
  sourceConsultedAt: date('source_consulted_at').notNull(),
  validatedBy: uuid('validated_by'),
  validatedAt: at('validated_at'),
  reviewDueAt: at('review_due_at'),
  approvalId: uuid('approval_id'),
  closedApprovalId: uuid('closed_approval_id'),
  createdAt: createdAt(),
});

export const complianceAlert = pgTable('compliance_alert', {
  id: id(),
  ruleId: uuid('rule_id').notNull(),
  kind: text('kind').notNull(),
  severity: text('severity').notNull(),
  status: text('status').notNull().default('open'),
  createdAt: createdAt(),
  resolvedAt: at('resolved_at'),
  resolvedBy: uuid('resolved_by'),
});

export const fxRate = pgTable(
  'fx_rate',
  {
    base: char('base', { length: 3 }).notNull(),
    quote: char('quote', { length: 3 }).notNull(),
    rate: numeric('rate', { precision: 20, scale: 10 }).notNull(),
    asOf: at('as_of').notNull(),
    source: text('source').notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.base, t.quote, t.asOf] })],
);

export const coupon = pgTable('coupon', {
  id: id(),
  code: text('code').notNull(),
  kind: text('kind').notNull(),
  percentBps: integer('percent_bps'),
  amount: money('amount'),
  currency: char('currency', { length: 3 }),
  minAmount: money('min_amount'),
  startsAt: at('starts_at'),
  endsAt: at('ends_at'),
  maxRedemptions: integer('max_redemptions'),
  redeemedCount: integer('redeemed_count').notNull().default(0),
  isActive: boolean('is_active').notNull().default(true),
  revision: integer('revision').notNull().default(1),
  approvalId: uuid('approval_id'),
  closedApprovalId: uuid('closed_approval_id'),
  createdAt: createdAt(),
  updatedAt: at('updated_at').notNull().defaultNow(),
});

export const couponRedemption = pgTable('coupon_redemption', {
  orderId: uuid('order_id').primaryKey(),
  couponId: uuid('coupon_id').notNull(),
  userId: uuid('user_id').notNull(),
  amount: money('amount').notNull(),
  currency: char('currency', { length: 3 }).notNull(),
  releasedAt: at('released_at'),
  createdAt: createdAt(),
});

export const hsReview = pgTable('hs_review', {
  id: id(),
  productId: uuid('product_id').notNull(),
  variantId: uuid('variant_id'),
  hsCode: char('hs_code', { length: 6 }).notNull(),
  sourceUrl: text('source_url').notNull(),
  status: text('status').notNull().default('suggested'),
  requestedBy: uuid('requested_by').notNull(),
  reviewedBy: uuid('reviewed_by'),
  reviewedAt: at('reviewed_at'),
  note: text('note'),
  createdAt: createdAt(),
});

export const complianceTables = {
  hsReview,
  tradeCountry,
  countryRegistry,
  tradeRule,
  tradeRuleVersion,
  complianceAlert,
  fxRate,
  coupon,
  couponRedemption,
};
