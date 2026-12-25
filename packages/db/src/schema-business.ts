// Miroir typé des migrations du parcours B2B, qui restent la source de vérité.
import { boolean, char, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

const id = () => uuid('id').primaryKey().defaultRandom();
const at = (name: string) => timestamp(name, { withTimezone: true });
const stamp = (name: string) => at(name).notNull().defaultNow();

export const businessAccount = pgTable('business_account', {
  id: id(),
  userId: uuid('user_id').notNull(),
  legalName: text('legal_name').notNull(),
  tradeName: text('trade_name'),
  country: char('country', { length: 2 }).notNull(),
  address: text('address').notNull(),
  taxId: text('tax_id'),
  phone: text('phone').notNull(),
  contactRole: text('contact_role').notNull(),
  status: text('status').notNull().default('pending'),
  priceGroup: text('price_group'),
  reviewNote: text('review_note'),
  infoRequested: boolean('info_requested').notNull().default(false),
  approvalId: uuid('approval_id'),
  createdAt: stamp('created_at'),
  updatedAt: stamp('updated_at'),
});

export const businessDocument = pgTable('business_document', {
  id: id(),
  businessAccountId: uuid('business_account_id').notNull(),
  kind: text('kind').notNull(),
  fileName: text('file_name').notNull(),
  contentType: text('content_type').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  sha256: char('sha256', { length: 64 }).notNull(),
  storageKey: text('storage_key').notNull(),
  scanStatus: text('scan_status').notNull(),
  uploadedAt: stamp('uploaded_at'),
});

export const businessReviewEvent = pgTable('business_review_event', {
  id: id(),
  businessAccountId: uuid('business_account_id').notNull(),
  actorId: uuid('actor_id').notNull(),
  action: text('action').notNull(),
  note: text('note'),
  createdAt: stamp('created_at'),
});

export const quoteRevision = pgTable('quote_revision', {
  id: id(),
  quoteId: uuid('quote_id').notNull(),
  revisionNo: integer('revision_no').notNull(),
  content: jsonb('content').notNull(),
  reason: text('reason').notNull(),
  validUntil: at('valid_until').notNull(),
  createdBy: uuid('created_by').notNull(),
  createdAt: stamp('created_at'),
  sentBy: uuid('sent_by'),
  sentAt: at('sent_at'),
});

export const quoteMessage = pgTable('quote_message', {
  id: id(),
  quoteId: uuid('quote_id').notNull(),
  authorId: uuid('author_id').notNull(),
  internal: boolean('internal').notNull().default(false),
  body: text('body').notNull(),
  createdAt: stamp('created_at'),
});

export const businessTables = {
  businessAccount,
  businessDocument,
  businessReviewEvent,
  quoteRevision,
  quoteMessage,
};
