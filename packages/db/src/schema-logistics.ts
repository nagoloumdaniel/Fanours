// Miroir typé des migrations d'expédition, qui restent la source de vérité.
import {
  bigint,
  boolean,
  char,
  date,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

const id = () => uuid('id').primaryKey().defaultRandom();
const stamp = (name: string) => timestamp(name, { withTimezone: true }).notNull().defaultNow();

export const shipment = pgTable('shipment', {
  id: id(),
  orderId: uuid('order_id').notNull(),
  carrier: text('carrier').notNull(),
  trackingNumber: text('tracking_number').notNull(),
  status: text('status').notNull().default('label_created'),
  dossier: jsonb('dossier').notNull(),
  estimatedFrom: date('estimated_from').notNull(),
  estimatedTo: date('estimated_to').notNull(),
  createdBy: uuid('created_by').notNull(),
  createdAt: stamp('created_at'),
  updatedAt: stamp('updated_at'),
});

export const trackingEvent = pgTable('tracking_event', {
  id: id(),
  shipmentId: uuid('shipment_id').notNull(),
  providerEventId: text('provider_event_id').notNull(),
  status: text('status').notNull(),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
  location: text('location'),
  receivedAt: stamp('received_at'),
});

export const orderDocument = pgTable('order_document', {
  id: id(),
  orderId: uuid('order_id').notNull(),
  name: text('name').notNull(),
  reference: text('reference').notNull(),
  fileName: text('file_name').notNull(),
  contentType: text('content_type').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  sha256: char('sha256', { length: 64 }).notNull(),
  storageKey: text('storage_key').notNull(),
  scanStatus: text('scan_status').notNull(),
  uploadedBy: uuid('uploaded_by').notNull(),
  uploadedAt: stamp('uploaded_at'),
  validatedBy: uuid('validated_by'),
  validatedAt: timestamp('validated_at', { withTimezone: true }),
});

export const returnRequest = pgTable('return_request', {
  id: id(),
  orderId: uuid('order_id').notNull(),
  reason: text('reason').notNull(),
  status: text('status').notNull().default('requested'),
  note: text('note'),
  decidedBy: uuid('decided_by'),
  refundId: uuid('refund_id'),
  createdAt: stamp('created_at'),
  updatedAt: stamp('updated_at'),
});

export const returnItem = pgTable(
  'return_item',
  {
    returnId: uuid('return_id').notNull(),
    orderLineId: uuid('order_line_id').notNull(),
    quantity: integer('quantity').notNull(),
  },
  (t) => [primaryKey({ columns: [t.returnId, t.orderLineId] })],
);

export const dispute = pgTable('dispute', {
  id: id(),
  orderId: uuid('order_id'),
  source: text('source').notNull().default('order'),
  contactEmail: text('contact_email'),
  accountId: uuid('account_id'),
  subject: text('subject'),
  locale: text('locale'),
  priority: text('priority').notNull().default('normal'),
  assignedTo: uuid('assigned_to'),
  refundRequestedMinor: bigint('refund_requested_minor', { mode: 'number' }),
  category: text('category').notNull(),
  status: text('status').notNull().default('open'),
  team: text('team'),
  closingReason: text('closing_reason'),
  createdAt: stamp('created_at'),
  updatedAt: stamp('updated_at'),
});

export const disputeMessage = pgTable('dispute_message', {
  id: id(),
  disputeId: uuid('dispute_id').notNull(),
  authorId: uuid('author_id'),
  internal: boolean('internal').notNull().default(false),
  body: text('body').notNull(),
  createdAt: stamp('created_at'),
});
