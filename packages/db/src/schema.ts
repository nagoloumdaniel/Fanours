// Miroir typé de migrations/*.sql, qui reste la source de vérité (index, CHECK,
// triggers). Le test schema-drift compare les colonnes aux deux.
import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  char,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

export const user = pgTable('user', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull(),
  emailNormalized: text('email_normalized').notNull(),
  emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
  passwordHash: text('password_hash'),
  displayName: text('display_name'),
  locale: text('locale').notNull().default('fr-FR'),
  theme: text('theme').notNull().default('auto'),
  status: text('status').notNull().default('active'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export const authIdentity = pgTable('auth_identity', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  provider: text('provider').notNull(),
  providerSubject: text('provider_subject').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const session = pgTable('session', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull(),
  profile: text('profile').notNull().default('client'),
  ipHash: text('ip_hash'),
  userAgent: text('user_agent'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  absoluteExpiresAt: timestamp('absolute_expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  revokedReason: text('revoked_reason'),
  elevatedAt: timestamp('elevated_at', { withTimezone: true }),
  mfaVerifiedAt: timestamp('mfa_verified_at', { withTimezone: true }),
});

export const mfaMethod = pgTable('mfa_method', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull().default('totp'),
  algorithm: text('algorithm').notNull().default('SHA1'),
  digits: integer('digits').notNull().default(6),
  periodSeconds: integer('period_seconds').notNull().default(30),
  secretCiphertext: text('secret_ciphertext').notNull(),
  secretKeyVersion: text('secret_key_version').notNull(),
  lastCounter: bigint('last_counter', { mode: 'number' }).notNull().default(0),
  confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
});

export const recoveryCode = pgTable('recovery_code', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  codeHash: text('code_hash').notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const authToken = pgTable('auth_token', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  purpose: text('purpose').notNull(),
  tokenHash: text('token_hash').notNull(),
  codeHash: text('code_hash'),
  attempts: integer('attempts').notNull().default(0),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const role = pgTable('role', {
  code: text('code').primaryKey(),
  label: text('label').notNull(),
  description: text('description').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const permission = pgTable('permission', {
  code: text('code').primaryKey(),
  roleCode: text('role_code')
    .notNull()
    .references(() => role.code, { onDelete: 'cascade' }),
  resource: text('resource').notNull(),
  action: text('action').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const userRole = pgTable(
  'user_role',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    roleCode: text('role_code')
      .notNull()
      .references(() => role.code, { onDelete: 'restrict' }),
    grantedBy: uuid('granted_by').references(() => user.id, { onDelete: 'set null' }),
    grantedAt: timestamp('granted_at', { withTimezone: true }).notNull().defaultNow(),
    isBootstrap: boolean('is_bootstrap').notNull().default(false),
  },
  (table) => [primaryKey({ columns: [table.userId, table.roleCode] })],
);

export const adminActionApproval = pgTable('admin_action_approval', {
  id: uuid('id').primaryKey().defaultRandom(),
  kind: text('kind').notNull(),
  payload: jsonb('payload').notNull(),
  payloadHash: text('payload_hash').notNull(),
  amount: numeric('amount', { precision: 18, scale: 4 }),
  currency: char('currency', { length: 3 }),
  requestedBy: uuid('requested_by')
    .notNull()
    .references(() => user.id, { onDelete: 'restrict' }),
  approvedBy: uuid('approved_by').references(() => user.id, { onDelete: 'restrict' }),
  approvalStatus: text('approval_status').notNull().default('pending'),
  correlationId: text('correlation_id').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  executedAt: timestamp('executed_at', { withTimezone: true }),
  executionRef: text('execution_ref'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const auditLog = pgTable('audit_log', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  actorId: uuid('actor_id'),
  actorRole: text('actor_role'),
  action: text('action').notNull(),
  objectType: text('object_type').notNull(),
  objectId: text('object_id').notNull(),
  result: text('result').notNull(),
  correlationId: text('correlation_id').notNull(),
  ipHash: text('ip_hash'),
  metadata: jsonb('metadata').notNull().default({}),
  prevHash: text('prev_hash'),
  entryHash: text('entry_hash')
    .notNull()
    // Calculé par le trigger : le défaut rend seulement le champ facultatif à l'insertion.
    .default(sql`''`),
});

export const outboxEvent = pgTable('outbox_event', {
  id: uuid('id').primaryKey().defaultRandom(),
  eventType: text('event_type').notNull(),
  aggregateType: text('aggregate_type').notNull(),
  aggregateId: text('aggregate_id').notNull(),
  payload: jsonb('payload').notNull().default({}),
  idempotencyKey: text('idempotency_key').notNull(),
  state: text('state').notNull().default('pending'),
  attempts: integer('attempts').notNull().default(0),
  availableAt: timestamp('available_at', { withTimezone: true }).notNull().defaultNow(),
  publishedAt: timestamp('published_at', { withTimezone: true }),
  lastError: text('last_error'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  eventVersion: integer('event_version').notNull().default(1),
  correlationId: text('correlation_id').notNull().default(''),
});

export const consumedEvent = pgTable(
  'consumed_event',
  {
    eventId: uuid('event_id').notNull(),
    consumer: text('consumer').notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.eventId, table.consumer] })],
);

export const tables = {
  user,
  authIdentity,
  session,
  mfaMethod,
  recoveryCode,
  authToken,
  role,
  permission,
  userRole,
  adminActionApproval,
  auditLog,
  outboxEvent,
  consumedEvent,
};
