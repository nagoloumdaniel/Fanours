// Miroir typé des migrations 0008 et suivantes, qui restent la source de vérité.
import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  char,
  customType,
  date,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' });

export const category = pgTable('category', {
  id: uuid('id').primaryKey().defaultRandom(),
  parentId: uuid('parent_id'),
  position: integer('position').notNull().default(0),
  imageKey: text('image_key'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const categoryTranslation = pgTable(
  'category_translation',
  {
    categoryId: uuid('category_id').notNull(),
    locale: text('locale').notNull(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    description: text('description').notNull().default(''),
  },
  (t) => [primaryKey({ columns: [t.categoryId, t.locale] })],
);

export const product = pgTable('product', {
  id: uuid('id').primaryKey().defaultRandom(),
  sku: text('sku').notNull(),
  status: text('status').notNull().default('draft'),
  salesModes: text('sales_modes').array().notNull(),
  moq: integer('moq').notNull(),
  orderMultiple: integer('order_multiple').notNull(),
  categoryId: uuid('category_id'),
  isFeatured: boolean('is_featured').notNull().default(false),
  position: integer('position').notNull().default(0),
  originCountry: char('origin_country', { length: 2 }).notNull(),
  hsCode: text('hs_code'),
  netWeightG: integer('net_weight_g').notNull(),
  grossWeightG: integer('gross_weight_g').notNull(),
  lengthMm: integer('length_mm').notNull(),
  widthMm: integer('width_mm').notNull(),
  heightMm: integer('height_mm').notNull(),
  prepDelayMinDays: integer('prep_delay_min_days').notNull().default(0),
  prepDelayMaxDays: integer('prep_delay_max_days').notNull().default(0),
  restockLeadDays: integer('restock_lead_days').notNull().default(0),
  requiredDocuments: text('required_documents').array().notNull().default([]),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const productTranslation = pgTable(
  'product_translation',
  {
    productId: uuid('product_id').notNull(),
    locale: text('locale').notNull(),
    name: text('name').notNull(),
    shortDesc: text('short_desc').notNull().default(''),
    description: text('description').notNull().default(''),
    slug: text('slug').notNull(),
    seoTitle: text('seo_title'),
    seoDesc: text('seo_desc'),
    searchVector: tsvector('search_vector').generatedAlwaysAs(sql``),
  },
  (t) => [primaryKey({ columns: [t.productId, t.locale] })],
);

export const productVariant = pgTable('product_variant', {
  id: uuid('id').primaryKey().defaultRandom(),
  productId: uuid('product_id').notNull(),
  sku: text('sku').notNull(),
  attributes: jsonb('attributes').notNull().default({}),
  barcode: text('barcode'),
  weightG: integer('weight_g'),
  moq: integer('moq'),
  orderMultiple: integer('order_multiple'),
  isActive: boolean('is_active').notNull().default(true),
});

export const productMedia = pgTable('product_media', {
  id: uuid('id').primaryKey().defaultRandom(),
  productId: uuid('product_id').notNull(),
  variantId: uuid('variant_id'),
  storageKey: text('storage_key').notNull(),
  mediaType: text('media_type').notNull().default('image'),
  position: integer('position').notNull().default(0),
  alt: jsonb('alt').notNull().default({}),
  width: integer('width'),
  height: integer('height'),
});

export const productCompliance = pgTable('product_compliance', {
  id: uuid('id').primaryKey().defaultRandom(),
  productId: uuid('product_id').notNull(),
  variantId: uuid('variant_id'),
  hsCodeProposed: text('hs_code_proposed'),
  hsCodeValidated: text('hs_code_validated'),
  hsVersion: text('hs_version'),
  hsAuthority: text('hs_authority'),
  originCountry: char('origin_country', { length: 2 }).notNull(),
  restrictedCountries: text('restricted_countries').array().notNull().default([]),
  requiredDocuments: text('required_documents').array().notNull().default([]),
  notes: text('notes'),
  reviewedBy: uuid('reviewed_by'),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
});

export const homeSlide = pgTable('home_slide', {
  id: uuid('id').primaryKey().defaultRandom(),
  imageKey: text('image_key').notNull(),
  linkPath: text('link_path').notNull(),
  position: integer('position').notNull().default(0),
  isActive: boolean('is_active').notNull().default(true),
  startsAt: timestamp('starts_at', { withTimezone: true }),
  endsAt: timestamp('ends_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const homeSlideTranslation = pgTable(
  'home_slide_translation',
  {
    slideId: uuid('slide_id').notNull(),
    locale: text('locale').notNull(),
    title: text('title').notNull(),
    ctaLabel: text('cta_label').notNull(),
  },
  (t) => [primaryKey({ columns: [t.slideId, t.locale] })],
);

export const priceTier = pgTable('price_tier', {
  id: uuid('id').primaryKey().defaultRandom(),
  productId: uuid('product_id').notNull(),
  variantId: uuid('variant_id'),
  channel: text('channel').notNull(),
  currency: char('currency', { length: 3 }).notNull(),
  minQty: integer('min_qty').notNull(),
  maxQty: integer('max_qty'),
  unitPrice: numeric('unit_price', { precision: 18, scale: 4 }).notNull(),
  validFrom: timestamp('valid_from', { withTimezone: true }).notNull().defaultNow(),
  validTo: timestamp('valid_to', { withTimezone: true }),
  approvalId: uuid('approval_id'),
  closedApprovalId: uuid('closed_approval_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const customerPriceRule = pgTable('customer_price_rule', {
  id: uuid('id').primaryKey().defaultRandom(),
  customerId: uuid('customer_id'),
  priceGroup: text('price_group'),
  productId: uuid('product_id').notNull(),
  variantId: uuid('variant_id'),
  minQty: integer('min_qty').notNull().default(1),
  unitPrice: numeric('unit_price', { precision: 18, scale: 4 }),
  discountBps: integer('discount_bps'),
  currency: char('currency', { length: 3 }).notNull(),
  priority: integer('priority').notNull().default(3),
  approvalId: uuid('approval_id'),
  closedApprovalId: uuid('closed_approval_id'),
  validFrom: timestamp('valid_from', { withTimezone: true }).notNull().defaultNow(),
  validTo: timestamp('valid_to', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const cart = pgTable('cart', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id'),
  currency: char('currency', { length: 3 }).notNull(),
  tokenHash: text('token_hash'),
  salesMode: text('sales_mode').notNull().default('wholesale'),
  closedAt: timestamp('closed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const cartItem = pgTable('cart_item', {
  id: uuid('id').primaryKey().defaultRandom(),
  cartId: uuid('cart_id').notNull(),
  variantId: uuid('variant_id').notNull(),
  qty: integer('qty').notNull(),
  priceSnapshot: jsonb('price_snapshot').notNull().default({}),
  idempotencyKey: text('idempotency_key').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const warehouse = pgTable('warehouse', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: text('code').notNull(),
  name: text('name').notNull(),
  country: char('country', { length: 2 }).notNull(),
  timezone: text('timezone').notNull().default('UTC'),
});

export const inventoryItem = pgTable('inventory_item', {
  id: uuid('id').primaryKey().defaultRandom(),
  warehouseId: uuid('warehouse_id').notNull(),
  variantId: uuid('variant_id').notNull(),
  onHand: integer('on_hand').notNull().default(0),
  reserved: integer('reserved').notNull().default(0),
  damaged: integer('damaged').notNull().default(0),
  inQualityControl: integer('in_quality_control').notNull().default(0),
  incoming: integer('incoming').notNull().default(0),
  safetyStock: integer('safety_stock').notNull().default(0),
  reorderPoint: integer('reorder_point').notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const stockCount = pgTable('stock_count', {
  id: uuid('id').primaryKey().defaultRandom(),
  warehouseId: uuid('warehouse_id').notNull(),
  status: text('status').notNull().default('open'),
  startedBy: uuid('started_by').notNull(),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  closedBy: uuid('closed_by'),
  closedAt: timestamp('closed_at', { withTimezone: true }),
});

export const stockCountLine = pgTable(
  'stock_count_line',
  {
    countId: uuid('count_id').notNull(),
    itemId: uuid('item_id').notNull(),
    expected: integer('expected').notNull(),
    counted: integer('counted').notNull(),
  },
  (t) => [primaryKey({ columns: [t.countId, t.itemId] })],
);

export const stockReservation = pgTable('stock_reservation', {
  id: uuid('id').primaryKey().defaultRandom(),
  cartId: uuid('cart_id').notNull(),
  variantId: uuid('variant_id').notNull(),
  warehouseId: uuid('warehouse_id').notNull(),
  qty: integer('qty').notNull(),
  state: text('state').notNull().default('held'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  idempotencyKey: text('idempotency_key').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const inventoryMovement = pgTable('inventory_movement', {
  id: uuid('id').primaryKey().defaultRandom(),
  itemId: uuid('item_id').notNull(),
  kind: text('kind').notNull(),
  qty: integer('qty').notNull(),
  reason: text('reason').notNull(),
  actorId: uuid('actor_id'),
  reservationId: uuid('reservation_id'),
  idempotencyKey: text('idempotency_key'),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
});

export const orders = pgTable('orders', {
  id: uuid('id').primaryKey().defaultRandom(),
  number: text('number').notNull(),
  userId: uuid('user_id').notNull(),
  status: text('status').notNull().default('draft'),
  currency: char('currency', { length: 3 }).notNull(),
  totalAmount: numeric('total_amount', { precision: 18, scale: 4 }).notNull(),
  refundedAmount: numeric('refunded_amount', { precision: 18, scale: 4 }).notNull().default('0'),
  idempotencyKey: text('idempotency_key').notNull(),
  incoterm: text('incoterm').notNull(),
  salesMode: text('sales_mode').notNull(),
  destinationCountry: char('destination_country', { length: 2 }).notNull(),
  snapshot: jsonb('snapshot').notNull(),
  quoteId: uuid('quote_id'),
  quoteRevisionId: uuid('quote_revision_id'),
  paymentTerms: text('payment_terms'),
  placedAt: timestamp('placed_at', { withTimezone: true }),
  paidAt: timestamp('paid_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const orderLine = pgTable('order_line', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: uuid('order_id').notNull(),
  variantId: uuid('variant_id').notNull(),
  sku: text('sku').notNull(),
  qty: integer('qty').notNull(),
  unitPrice: numeric('unit_price', { precision: 18, scale: 4 }).notNull(),
  priceTierRef: jsonb('price_tier_ref').notNull(),
  taxAmount: numeric('tax_amount', { precision: 18, scale: 4 }).notNull().default('0'),
  dutyAmount: numeric('duty_amount', { precision: 18, scale: 4 }).notNull().default('0'),
  lineTotal: numeric('line_total', { precision: 18, scale: 4 }).notNull(),
  snapshot: jsonb('snapshot').notNull().default({}),
});

export const orderStatusEvent = pgTable('order_status_event', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: uuid('order_id').notNull(),
  fromStatus: text('from_status').notNull(),
  toStatus: text('to_status').notNull(),
  actorType: text('actor_type').notNull(),
  actorId: uuid('actor_id'),
  reason: text('reason'),
  correlationId: text('correlation_id').notNull(),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
});

export const payment = pgTable('payment', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: uuid('order_id').notNull(),
  provider: text('provider').notNull(),
  providerPaymentId: text('provider_payment_id'),
  method: text('method').notNull(),
  currency: char('currency', { length: 3 }).notNull(),
  amount: numeric('amount', { precision: 18, scale: 4 }).notNull(),
  status: text('status').notNull().default('pending'),
  idempotencyKey: text('idempotency_key').notNull(),
  paidAt: timestamp('paid_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const paymentEvent = pgTable('payment_event', {
  id: uuid('id').primaryKey().defaultRandom(),
  paymentId: uuid('payment_id'),
  provider: text('provider').notNull(),
  providerEventId: text('provider_event_id').notNull(),
  type: text('type').notNull(),
  rawPayload: jsonb('raw_payload').notNull(),
  signatureValid: boolean('signature_valid').notNull(),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  processedAt: timestamp('processed_at', { withTimezone: true }),
  processingResult: text('processing_result'),
});

export const refund = pgTable('refund', {
  id: uuid('id').primaryKey().defaultRandom(),
  paymentId: uuid('payment_id').notNull(),
  providerRefundId: text('provider_refund_id'),
  amount: numeric('amount', { precision: 18, scale: 4 }).notNull(),
  currency: char('currency', { length: 3 }).notNull(),
  reason: text('reason').notNull(),
  status: text('status').notNull().default('pending'),
  requestedBy: uuid('requested_by').notNull(),
  approvedBy: uuid('approved_by'),
  idempotencyKey: text('idempotency_key').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  approvalId: uuid('approval_id'),
});

export const invoice = pgTable('invoice', {
  id: uuid('id').primaryKey().defaultRandom(),
  number: text('number').notNull(),
  orderId: uuid('order_id').notNull(),
  type: text('type').notNull(),
  currency: char('currency', { length: 3 }).notNull(),
  total: numeric('total', { precision: 18, scale: 4 }).notNull(),
  issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
  pdfStorageKey: text('pdf_storage_key'),
  locale: text('locale').notNull(),
  templateVersion: text('template_version').notNull(),
  seq: integer('seq').notNull(),
  refundId: uuid('refund_id'),
  snapshot: jsonb('snapshot').notNull().default({}),
});

export const notification = pgTable('notification', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull(),
  type: text('type').notNull(),
  channel: text('channel').notNull().default('in_app'),
  payload: jsonb('payload').notNull(),
  locale: text('locale').notNull().default('fr-FR'),
  readAt: timestamp('read_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  dedupeKey: text('dedupe_key'),
});

export const notificationPreference = pgTable(
  'notification_preference',
  {
    userId: uuid('user_id').notNull(),
    type: text('type').notNull(),
    channel: text('channel').notNull(),
    enabled: boolean('enabled').notNull().default(true),
  },
  (t) => [primaryKey({ columns: [t.userId, t.type, t.channel] })],
);

export const emailTemplate = pgTable(
  'email_template',
  {
    templateKey: text('template_key').notNull(),
    locale: text('locale').notNull(),
    version: integer('version').notNull(),
    subject: text('subject').notNull(),
    bodyHtml: text('body_html').notNull(),
  },
  (t) => [primaryKey({ columns: [t.templateKey, t.locale, t.version] })],
);

export const emailDelivery = pgTable('email_delivery', {
  id: uuid('id').primaryKey().defaultRandom(),
  templateKey: text('template_key').notNull(),
  toEmail: text('to_email').notNull(),
  templateVersion: integer('template_version').notNull(),
  locale: text('locale').notNull(),
  idempotencyKey: text('idempotency_key').notNull(),
  status: text('status').notNull().default('pending'),
  providerMessageId: text('provider_message_id'),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  userId: uuid('user_id'),
  payload: jsonb('payload').notNull().default({}),
  attempts: integer('attempts').notNull().default(0),
  nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
  lastError: text('last_error'),
});

export const invoiceCounter = pgTable(
  'invoice_counter',
  {
    type: text('type').notNull(),
    year: integer('year').notNull(),
    last: integer('last').notNull(),
  },
  (t) => [primaryKey({ columns: [t.type, t.year] })],
);

export const webhookEvent = pgTable('webhook_event', {
  id: uuid('id').primaryKey().defaultRandom(),
  provider: text('provider').notNull(),
  providerEventId: text('provider_event_id').notNull(),
  type: text('type').notNull(),
  signatureValid: boolean('signature_valid').notNull(),
  payload: jsonb('payload').notNull(),
  status: text('status').notNull().default('received'),
  attempts: integer('attempts').notNull().default(0),
  lastError: text('last_error'),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
});

export const currency = pgTable('currency', {
  code: char('code', { length: 3 }).primaryKey(),
  isEnabled: boolean('is_enabled').notNull().default(false),
});

export const address = pgTable('address', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull(),
  kind: text('kind').notNull(),
  recipient: text('recipient').notNull(),
  company: text('company'),
  line1: text('line1').notNull(),
  line2: text('line2'),
  postalCode: text('postal_code'),
  city: text('city').notNull(),
  region: text('region'),
  country: char('country', { length: 2 }).notNull(),
  phone: text('phone').notNull(),
  isDefault: boolean('is_default').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const shippingRate = pgTable(
  'shipping_rate',
  {
    country: char('country', { length: 2 }).notNull(),
    currency: char('currency', { length: 3 }).notNull(),
    incoterm: text('incoterm').notNull().default('DAP'),
    baseAmount: numeric('base_amount', { precision: 18, scale: 4 }).notNull(),
    perKgAmount: numeric('per_kg_amount', { precision: 18, scale: 4 }).notNull().default('0'),
    minDays: integer('min_days').notNull(),
    maxDays: integer('max_days').notNull(),
    isActive: boolean('is_active').notNull().default(true),
  },
  (t) => [primaryKey({ columns: [t.country, t.currency] })],
);

export const quoteRequest = pgTable('quote_request', {
  id: uuid('id').primaryKey().defaultRandom(),
  number: text('number').notNull(),
  userId: uuid('user_id').notNull(),
  status: text('status').notNull().default('submitted'),
  snapshot: jsonb('snapshot').notNull(),
  idempotencyKey: text('idempotency_key').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const commerceTables = {
  currency,
  category,
  categoryTranslation,
  product,
  productTranslation,
  productVariant,
  productMedia,
  productCompliance,
  homeSlide,
  homeSlideTranslation,
  priceTier,
  customerPriceRule,
  cart,
  cartItem,
  warehouse,
  inventoryItem,
  stockReservation,
  inventoryMovement,
  orders,
  orderLine,
  orderStatusEvent,
  payment,
  paymentEvent,
  refund,
  invoice,
  notification,
  notificationPreference,
  emailTemplate,
  emailDelivery,
  invoiceCounter,
  webhookEvent,
  address,
  shippingRate,
  quoteRequest,
};

export const paymentReconciliation = pgTable('payment_reconciliation', {
  id: uuid('id').primaryKey().defaultRandom(),
  day: date('day').notNull(),
  provider: text('provider').notNull(),
  startedBy: uuid('started_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  lastRunAt: timestamp('last_run_at', { withTimezone: true }).notNull().defaultNow(),
});

export const paymentReconciliationLine = pgTable('payment_reconciliation_line', {
  id: uuid('id').primaryKey().defaultRandom(),
  runId: uuid('run_id').notNull(),
  reference: text('reference').notNull(),
  kind: text('kind').notNull(),
  currency: char('currency', { length: 3 }).notNull(),
  orderId: uuid('order_id'),
  internalMinor: bigint('internal_minor', { mode: 'number' }),
  providerMinor: bigint('provider_minor', { mode: 'number' }),
  differenceMinor: bigint('difference_minor', { mode: 'number' }).notNull(),
  status: text('status').notNull(),
  state: text('state').notNull().default('open'),
  note: text('note'),
  ownerId: uuid('owner_id'),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  resolvedBy: uuid('resolved_by'),
  proposedState: text('proposed_state'),
});

export const paymentReconciliationNote = pgTable('payment_reconciliation_note', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  lineId: uuid('line_id').notNull(),
  actorId: uuid('actor_id').notNull(),
  action: text('action').notNull(),
  note: text('note').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
