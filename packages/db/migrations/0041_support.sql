-- Support (cahier §16.11) : le litige devient le ticket, avec ou sans commande.
-- Aucune seconde file : un message de contact est un ticket sans commande.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

ALTER TABLE dispute ALTER COLUMN order_id DROP NOT NULL; -- migrate:contract
ALTER TABLE dispute
  ADD COLUMN source text NOT NULL DEFAULT 'order',
  ADD COLUMN contact_email text,
  ADD COLUMN subject text,
  ADD COLUMN locale text,
  ADD COLUMN priority text NOT NULL DEFAULT 'normal',
  ADD COLUMN assigned_to uuid REFERENCES "user" (id) ON DELETE RESTRICT,
  ADD COLUMN refund_requested_minor bigint,
  ADD CONSTRAINT ck_dispute_source CHECK (source IN ('order', 'contact', 'account_deletion')),
  ADD CONSTRAINT ck_dispute_priority CHECK (priority IN ('low', 'normal', 'high', 'critical')),
  ADD CONSTRAINT ck_dispute_contact CHECK (
    CASE WHEN source = 'order' THEN order_id IS NOT NULL
         ELSE order_id IS NULL AND contact_email IS NOT NULL AND subject IS NOT NULL
              AND locale IN ('fr-FR', 'en', 'zh-CN') END
  ),
  ADD CONSTRAINT ck_dispute_subject CHECK (length(subject) BETWEEN 3 AND 150),
  ADD CONSTRAINT ck_dispute_email CHECK (length(contact_email) <= 254),
  ADD CONSTRAINT ck_dispute_refund CHECK (refund_requested_minor > 0);
CREATE INDEX ix_dispute_assigned ON dispute (assigned_to);
CREATE INDEX ix_dispute_contact ON dispute (contact_email) WHERE status <> 'closed';

-- Sans auteur : le message d'un visiteur, jamais une note interne.
ALTER TABLE dispute_message ALTER COLUMN author_id DROP NOT NULL; -- migrate:contract
ALTER TABLE dispute_message
  ADD CONSTRAINT ck_dispute_message_author CHECK (author_id IS NOT NULL OR NOT internal);

GRANT UPDATE (priority, assigned_to, refund_requested_minor) ON dispute TO fanours_app;
