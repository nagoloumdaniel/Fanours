-- 0013_notification_and_events.sql
-- Notifications, e-mails, webhooks, et version d'événement sur l'outbox de 0004.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

CREATE TABLE notification (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
  type       text NOT NULL,
  channel    text NOT NULL DEFAULT 'in_app',
  payload    jsonb NOT NULL,
  locale     text NOT NULL DEFAULT 'fr-FR',
  read_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_notification_locale CHECK (locale IN ('fr-FR', 'en', 'zh-CN'))
);
CREATE INDEX ix_notification_user ON notification (user_id, read_at, created_at);

CREATE TABLE notification_preference (
  user_id uuid NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
  type    text NOT NULL,
  channel text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  PRIMARY KEY (user_id, type, channel)
);

CREATE TABLE email_template (
  template_key text NOT NULL,
  locale       text NOT NULL,
  version      integer NOT NULL,
  subject      text NOT NULL,
  body_html    text NOT NULL,
  PRIMARY KEY (template_key, locale, version),
  CONSTRAINT ck_email_template_locale CHECK (locale IN ('fr-FR', 'en', 'zh-CN'))
);

CREATE TABLE email_delivery (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_key        text NOT NULL,
  to_email            text NOT NULL,
  template_version    integer NOT NULL,
  locale              text NOT NULL,
  idempotency_key     text NOT NULL,
  status              text NOT NULL DEFAULT 'pending',
  provider_message_id text,
  sent_at             timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_email_delivery_key UNIQUE (idempotency_key),
  CONSTRAINT ck_email_delivery_status CHECK (status IN ('pending', 'sent', 'delivered', 'bounced', 'failed')),
  CONSTRAINT ck_email_delivery_locale CHECK (locale IN ('fr-FR', 'en', 'zh-CN'))
);
CREATE INDEX ix_email_delivery_status ON email_delivery (status, created_at);

CREATE TABLE webhook_event (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider          text NOT NULL,
  provider_event_id text NOT NULL,
  type              text NOT NULL,
  signature_valid   boolean NOT NULL,
  payload           jsonb NOT NULL,
  status            text NOT NULL DEFAULT 'received',
  attempts          integer NOT NULL DEFAULT 0,
  last_error        text,
  received_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_webhook_event UNIQUE (provider, provider_event_id),
  CONSTRAINT ck_webhook_event_status CHECK (status IN ('received', 'processed', 'rejected', 'failed'))
);
CREATE INDEX ix_webhook_event_status ON webhook_event (status, received_at);

ALTER TABLE outbox_event
  ADD COLUMN event_version integer NOT NULL DEFAULT 1,
  ADD COLUMN correlation_id text NOT NULL DEFAULT '';

GRANT SELECT, INSERT, UPDATE ON notification, email_delivery, webhook_event TO fanours_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON notification_preference TO fanours_app;
GRANT SELECT ON email_template TO fanours_app;
