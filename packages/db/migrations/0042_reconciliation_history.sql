-- 0042_reconciliation_history.sql
-- Clore un écart d'argent se fait à deux, et aucune note ne disparaît.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

ALTER TABLE payment_reconciliation_line DROP CONSTRAINT ck_reconciliation_state; -- migrate:contract
ALTER TABLE payment_reconciliation_line
  ADD COLUMN proposed_state text,
  ADD CONSTRAINT ck_reconciliation_state CHECK (
    state IN ('open', 'investigating', 'pending_review', 'accepted', 'resolved')),
  ADD CONSTRAINT ck_reconciliation_proposed CHECK (
    proposed_state IN ('accepted', 'resolved')),
  ADD CONSTRAINT ck_reconciliation_pending CHECK (
    (state = 'pending_review') = (proposed_state IS NOT NULL));

-- Ajout seul : le rôle applicatif ne reçoit ni UPDATE ni DELETE.
CREATE TABLE payment_reconciliation_note (
  id         bigserial PRIMARY KEY,
  line_id    uuid NOT NULL REFERENCES payment_reconciliation_line (id) ON DELETE RESTRICT,
  actor_id   uuid NOT NULL REFERENCES "user" (id) ON DELETE RESTRICT,
  action     text NOT NULL,
  note       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_reconciliation_note_action CHECK (
    action IN ('investigate', 'accept', 'resolve', 'approve')),
  CONSTRAINT ck_reconciliation_note_length CHECK (length(note) BETWEEN 10 AND 1000)
);
CREATE INDEX ix_reconciliation_note_line ON payment_reconciliation_note (line_id);
CREATE INDEX ix_reconciliation_note_actor ON payment_reconciliation_note (actor_id);

GRANT SELECT, INSERT ON payment_reconciliation_note TO fanours_app;
GRANT USAGE ON SEQUENCE payment_reconciliation_note_id_seq TO fanours_app;
