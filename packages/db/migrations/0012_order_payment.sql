-- 0012_order_payment.sql
-- Commandes, paiements, remboursements et factures (services en lot suivant). Aucun DELETE pour l'application.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

CREATE SEQUENCE order_number_seq;

CREATE TABLE orders (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number              text NOT NULL,
  user_id             uuid NOT NULL REFERENCES "user" (id) ON DELETE RESTRICT,
  status              text NOT NULL DEFAULT 'draft',
  currency            char(3) NOT NULL,
  total_amount        numeric(18, 4) NOT NULL,
  refunded_amount     numeric(18, 4) NOT NULL DEFAULT 0,
  idempotency_key     text NOT NULL,
  incoterm            text NOT NULL,
  sales_mode          text NOT NULL,
  destination_country char(2) NOT NULL,
  snapshot            jsonb NOT NULL,
  placed_at           timestamptz,
  paid_at             timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_orders_number UNIQUE (number),
  CONSTRAINT uq_orders_key UNIQUE (idempotency_key),
  CONSTRAINT ck_orders_amounts CHECK (
    total_amount >= 0 AND refunded_amount >= 0 AND refunded_amount <= total_amount
  ),
  CONSTRAINT ck_orders_currency CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT ck_orders_status CHECK (status IN (
    'draft', 'pending_payment', 'payment_processing', 'payment_failed', 'paid', 'cancelled',
    'cancellation_requested', 'awaiting_review', 'confirmed', 'processing', 'partially_fulfilled',
    'shipped', 'in_transit', 'customs_action_required', 'delivered', 'disputed', 'completed',
    'refund_pending', 'partially_refunded', 'refunded')),
  CONSTRAINT ck_orders_incoterm CHECK (incoterm IN ('EXW', 'FOB', 'CIF', 'DAP', 'DDP')),
  CONSTRAINT ck_orders_sales_mode CHECK (sales_mode IN ('wholesale', 'retail')),
  CONSTRAINT ck_orders_country CHECK (destination_country ~ '^[A-Z]{2}$')
);
CREATE INDEX ix_orders_user ON orders (user_id, created_at);
CREATE INDEX ix_orders_status ON orders (status, placed_at);

CREATE TABLE order_line (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id       uuid NOT NULL REFERENCES orders (id) ON DELETE RESTRICT,
  variant_id     uuid NOT NULL REFERENCES product_variant (id) ON DELETE RESTRICT,
  sku            text NOT NULL,
  qty            integer NOT NULL,
  unit_price     numeric(18, 4) NOT NULL,
  price_tier_ref jsonb NOT NULL,
  tax_amount     numeric(18, 4) NOT NULL DEFAULT 0,
  duty_amount    numeric(18, 4) NOT NULL DEFAULT 0,
  line_total     numeric(18, 4) NOT NULL,
  snapshot       jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT ck_order_line_amounts CHECK (
    qty > 0 AND unit_price >= 0 AND tax_amount >= 0 AND duty_amount >= 0
    AND line_total = qty * unit_price + tax_amount + duty_amount
  )
);
CREATE INDEX ix_order_line_order ON order_line (order_id);
CREATE INDEX ix_order_line_variant ON order_line (variant_id);

CREATE TABLE order_status_event (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id       uuid NOT NULL REFERENCES orders (id) ON DELETE RESTRICT,
  from_status    text NOT NULL,
  to_status      text NOT NULL,
  actor_type     text NOT NULL,
  actor_id       uuid,
  reason         text,
  correlation_id text NOT NULL,
  occurred_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_order_status_event_actor CHECK (actor_type IN ('system', 'customer', 'admin', 'provider'))
);
CREATE INDEX ix_order_status_event_order ON order_status_event (order_id, occurred_at);

CREATE TABLE payment (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id            uuid NOT NULL REFERENCES orders (id) ON DELETE RESTRICT,
  provider            text NOT NULL,
  provider_payment_id text,
  method              text NOT NULL,
  currency            char(3) NOT NULL,
  amount              numeric(18, 4) NOT NULL,
  status              text NOT NULL DEFAULT 'pending',
  idempotency_key     text NOT NULL,
  paid_at             timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_payment_provider_ref UNIQUE (provider, provider_payment_id),
  CONSTRAINT uq_payment_key UNIQUE (idempotency_key),
  CONSTRAINT ck_payment_amount CHECK (amount > 0),
  CONSTRAINT ck_payment_status CHECK (status IN (
    'pending', 'processing', 'succeeded', 'failed', 'expired', 'partially_refunded', 'refunded', 'disputed'))
);
CREATE INDEX ix_payment_order ON payment (order_id);
CREATE INDEX ix_payment_status ON payment (status, created_at);

CREATE TABLE payment_event (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id        uuid REFERENCES payment (id) ON DELETE RESTRICT,
  provider          text NOT NULL,
  provider_event_id text NOT NULL,
  type              text NOT NULL,
  raw_payload       jsonb NOT NULL,
  signature_valid   boolean NOT NULL,
  received_at       timestamptz NOT NULL DEFAULT now(),
  processed_at      timestamptz,
  processing_result text,
  CONSTRAINT uq_payment_event UNIQUE (provider, provider_event_id)
);
CREATE INDEX ix_payment_event_payment ON payment_event (payment_id, received_at);

CREATE TABLE refund (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id         uuid NOT NULL REFERENCES payment (id) ON DELETE RESTRICT,
  provider_refund_id text,
  amount             numeric(18, 4) NOT NULL,
  currency           char(3) NOT NULL,
  reason             text NOT NULL,
  status             text NOT NULL DEFAULT 'pending',
  requested_by       uuid NOT NULL REFERENCES "user" (id) ON DELETE RESTRICT,
  approved_by        uuid REFERENCES "user" (id) ON DELETE RESTRICT,
  idempotency_key    text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_refund_provider_ref UNIQUE (provider_refund_id),
  CONSTRAINT uq_refund_key UNIQUE (idempotency_key),
  CONSTRAINT ck_refund_amount CHECK (amount > 0),
  CONSTRAINT ck_refund_no_self_approval CHECK (approved_by <> requested_by),
  CONSTRAINT ck_refund_status CHECK (status IN ('pending', 'succeeded', 'failed', 'cancelled'))
);
CREATE INDEX ix_refund_payment ON refund (payment_id);

CREATE TABLE invoice (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number           text NOT NULL,
  order_id         uuid NOT NULL REFERENCES orders (id) ON DELETE RESTRICT,
  type             text NOT NULL,
  currency         char(3) NOT NULL,
  total            numeric(18, 4) NOT NULL,
  issued_at        timestamptz NOT NULL DEFAULT now(),
  pdf_storage_key  text,
  locale           text NOT NULL,
  template_version text NOT NULL,
  seq              integer NOT NULL,
  CONSTRAINT uq_invoice_number UNIQUE (number),
  CONSTRAINT uq_invoice_order_type UNIQUE (order_id, type),
  CONSTRAINT ck_invoice_type CHECK (type IN ('commercial_export', 'fiscal', 'receipt', 'credit_note')),
  CONSTRAINT ck_invoice_total CHECK (total >= 0),
  CONSTRAINT ck_invoice_locale CHECK (locale IN ('fr-FR', 'en', 'zh-CN'))
);

GRANT SELECT, INSERT, UPDATE ON orders, payment, payment_event, refund, invoice TO fanours_app;
GRANT SELECT, INSERT ON order_line, order_status_event TO fanours_app;
GRANT USAGE ON SEQUENCE order_number_seq TO fanours_app;
