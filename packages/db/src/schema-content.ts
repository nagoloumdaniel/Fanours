// Miroir typé de 0040_content.sql, qui reste la source de vérité.
import { boolean, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';

const stamp = (name: string) => timestamp(name, { withTimezone: true }).notNull().defaultNow();

export const contentPage = pgTable('content_page', {
  id: uuid('id').primaryKey().defaultRandom(),
  slug: text('slug').notNull(),
  status: text('status').notNull().default('draft'),
  indexable: boolean('indexable').notNull().default(true),
  createdBy: uuid('created_by').notNull(),
  createdAt: stamp('created_at'),
  updatedAt: stamp('updated_at'),
  publishedAt: timestamp('published_at', { withTimezone: true }),
});

export const contentPageTranslation = pgTable(
  'content_page_translation',
  {
    pageId: uuid('page_id').notNull(),
    locale: text('locale').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    metaTitle: text('meta_title'),
    metaDescription: text('meta_description'),
  },
  (t) => [primaryKey({ columns: [t.pageId, t.locale] })],
);

export const redirectRule = pgTable('redirect_rule', {
  id: uuid('id').primaryKey().defaultRandom(),
  fromPath: text('from_path').notNull(),
  toPath: text('to_path').notNull(),
  createdBy: uuid('created_by').notNull(),
  createdAt: stamp('created_at'),
});

export const contentTables = { contentPage, contentPageTranslation, redirectRule };
