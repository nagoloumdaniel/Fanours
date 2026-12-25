// Miroir typé des migrations d'expédition, qui restent la source de vérité.
import { date, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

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

export const logisticsTables = { shipment, trackingEvent };
