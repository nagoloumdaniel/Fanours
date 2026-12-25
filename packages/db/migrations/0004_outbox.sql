-- 0004_outbox.sql
-- Outbox transactionnelle : l'evenement est ecrit dans la meme transaction que
-- l'etat metier, puis publie par un relay. La consommation est idempotente via
-- consumed_event (event_id, consumer).
SET lock_timeout = '3s';
SET statement_timeout = '30s';

CREATE TABLE IF NOT EXISTS outbox_event (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type      text NOT NULL,
  aggregate_type  text NOT NULL,
  aggregate_id    text NOT NULL,
  payload         jsonb NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key text NOT NULL,
  state           text NOT NULL DEFAULT 'pending',
  attempts        integer NOT NULL DEFAULT 0,
  available_at    timestamptz NOT NULL DEFAULT now(),
  published_at    timestamptz,
  last_error      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_outbox_idempotency_key UNIQUE (idempotency_key),
  CONSTRAINT ck_outbox_state CHECK (
    state IN ('pending', 'published', 'failed', 'dead')
  ),
  CONSTRAINT ck_outbox_attempts CHECK (attempts >= 0),
  CONSTRAINT ck_outbox_published CHECK (state <> 'published' OR published_at IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_outbox_event_state_available_at
  ON outbox_event (state, available_at)
  WHERE state IN ('pending', 'failed');

CREATE INDEX IF NOT EXISTS idx_outbox_event_aggregate
  ON outbox_event (aggregate_type, aggregate_id);

CREATE TABLE IF NOT EXISTS consumed_event (
  event_id    uuid NOT NULL,
  consumer    text NOT NULL,
  consumed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, consumer)
);

CREATE INDEX IF NOT EXISTS ix_consumed_event_consumed_at
  ON consumed_event (consumed_at DESC);
