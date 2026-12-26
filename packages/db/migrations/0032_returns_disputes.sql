-- Retours et litiges (cahier §12.4 et §12.5). Le remboursement reste celui du
-- paiement : à deux personnes, rattaché au paiement d'origine.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

CREATE TABLE return_request (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id   uuid NOT NULL REFERENCES orders (id) ON DELETE RESTRICT,
  reason     text NOT NULL,
  status     text NOT NULL DEFAULT 'requested',
  note       text,
  decided_by uuid REFERENCES "user" (id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_return_reason CHECK (length(reason) BETWEEN 3 AND 2000),
  CONSTRAINT ck_return_status CHECK (status IN ('requested', 'authorized', 'rejected',
    'in_transit', 'received', 'inspected', 'refunded', 'replaced', 'closed'))
);
CREATE INDEX ix_return_request_order ON return_request (order_id);
CREATE INDEX ix_return_request_status ON return_request (status, created_at);
CREATE INDEX ix_return_request_decider ON return_request (decided_by);

CREATE TABLE return_item (
  return_id     uuid NOT NULL REFERENCES return_request (id) ON DELETE RESTRICT,
  order_line_id uuid NOT NULL REFERENCES order_line (id) ON DELETE RESTRICT,
  quantity      integer NOT NULL,
  PRIMARY KEY (return_id, order_line_id),
  CONSTRAINT ck_return_item_quantity CHECK (quantity > 0)
);
CREATE INDEX ix_return_item_line ON return_item (order_line_id);

CREATE TABLE dispute (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id       uuid NOT NULL REFERENCES orders (id) ON DELETE RESTRICT,
  category       text NOT NULL,
  status         text NOT NULL DEFAULT 'open',
  team           text,
  closing_reason text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_dispute_category CHECK (category IN ('delay', 'missing_item', 'damage',
    'non_conformity', 'payment', 'customs', 'return', 'other')),
  CONSTRAINT ck_dispute_status CHECK (status IN ('open', 'escalated', 'closed')),
  CONSTRAINT ck_dispute_team CHECK (team IN ('finance', 'logistics', 'compliance')),
  CONSTRAINT ck_dispute_closed CHECK ((status = 'closed') = (closing_reason IS NOT NULL))
);
-- Un seul litige ouvert par motif et par commande.
CREATE UNIQUE INDEX uq_dispute_open ON dispute (order_id, category) WHERE status <> 'closed';
CREATE INDEX ix_dispute_order ON dispute (order_id);
CREATE INDEX ix_dispute_status ON dispute (status, created_at);

CREATE TABLE dispute_message (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dispute_id uuid NOT NULL REFERENCES dispute (id) ON DELETE RESTRICT,
  author_id  uuid NOT NULL REFERENCES "user" (id) ON DELETE RESTRICT,
  internal   boolean NOT NULL DEFAULT false,
  body       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT ck_dispute_message_body CHECK (length(body) BETWEEN 1 AND 2000)
);
CREATE INDEX ix_dispute_message_dispute ON dispute_message (dispute_id, created_at);
CREATE INDEX ix_dispute_message_author ON dispute_message (author_id);

REVOKE UPDATE, DELETE ON return_request, return_item, dispute, dispute_message FROM fanours_app;
GRANT SELECT, INSERT ON return_request, return_item, dispute, dispute_message TO fanours_app;
GRANT UPDATE (status, note, decided_by, updated_at) ON return_request TO fanours_app;
GRANT UPDATE (status, team, closing_reason, updated_at) ON dispute TO fanours_app;
