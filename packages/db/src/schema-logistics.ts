// Miroir typé des migrations d'expédition, qui restent la source de vérité.
import {
  boolean,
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
  orderId: uuid('order_id').notNull(),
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
  authorId: uuid('author_id').notNull(),
  internal: boolean('internal').notNull().default(false),
  body: text('body').notNull(),
  createdAt: stamp('created_at'),
});
