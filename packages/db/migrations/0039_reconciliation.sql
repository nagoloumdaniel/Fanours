-- 0039_reconciliation.sql
-- Rapprochement quotidien : ce que la boutique a enregistré face à ce que le prestataire a dit.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

CREATE TABLE payment_reconciliation (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  day         date NOT NULL,
  provider    text NOT NULL,
  started_by  uuid REFERENCES "user" (id) ON DELETE RESTRICT,
  created_at  timestamptz NOT NULL DEFAULT now(),
  last_run_at timestamptz NOT NULL DEFAULT now(),
  -- Un seul rapprochement par jour : le relancer met ses lignes à jour.
  CONSTRAINT uq_payment_reconciliation UNIQUE (day, provider)
);

-- Montants en unités mineures, comme les messages du prestataire.
CREATE TABLE payment_reconciliation_line (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id           uuid NOT NULL REFERENCES payment_reconciliation (id) ON DELETE CASCADE,
  reference        text NOT NULL,
  kind             text NOT NULL,
  currency         char(3) NOT NULL,
  order_id         uuid REFERENCES orders (id) ON DELETE RESTRICT,
  internal_minor   bigint,
  provider_minor   bigint,
  difference_minor bigint NOT NULL,
  status           text NOT NULL,
  state            text NOT NULL DEFAULT 'open',
  note             text,
  owner_id         uuid REFERENCES "user" (id) ON DELETE RESTRICT,
  resolved_at      timestamptz,
  resolved_by      uuid REFERENCES "user" (id) ON DELETE RESTRICT,
  CONSTRAINT uq_reconciliation_line UNIQUE (run_id, reference, kind, currency),
  CONSTRAINT ck_reconciliation_kind CHECK (kind IN ('payment', 'refund')),
  CONSTRAINT ck_reconciliation_status CHECK (
    status IN ('matched', 'variance', 'missing_internal', 'missing_provider')),
  CONSTRAINT ck_reconciliation_state CHECK (
    state IN ('open', 'investigating', 'accepted', 'resolved')),
  CONSTRAINT ck_reconciliation_owner CHECK (state <> 'investigating' OR owner_id IS NOT NULL),
  CONSTRAINT ck_reconciliation_resolved CHECK ((state = 'resolved') = (resolved_at IS NOT NULL))
);
CREATE INDEX ix_reconciliation_line_order ON payment_reconciliation_line (order_id);
CREATE INDEX ix_reconciliation_line_owner ON payment_reconciliation_line (owner_id);

GRANT SELECT, INSERT, UPDATE ON payment_reconciliation, payment_reconciliation_line TO fanours_app;
