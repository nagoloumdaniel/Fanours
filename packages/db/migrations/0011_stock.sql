-- 0011_stock.sql
-- Stock : entrepôts, soldes, journal des mouvements (ajout seul) et réservations.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

CREATE TABLE warehouse (
  id       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code     text NOT NULL,
  name     text NOT NULL,
  country  char(2) NOT NULL,
  timezone text NOT NULL DEFAULT 'UTC',
  CONSTRAINT uq_warehouse_code UNIQUE (code),
  CONSTRAINT ck_warehouse_country CHECK (country ~ '^[A-Z]{2}$')
);

CREATE TABLE inventory_item (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  warehouse_id       uuid NOT NULL REFERENCES warehouse (id) ON DELETE RESTRICT,
  variant_id         uuid NOT NULL REFERENCES product_variant (id) ON DELETE RESTRICT,
  on_hand            integer NOT NULL DEFAULT 0,
  reserved           integer NOT NULL DEFAULT 0,
  damaged            integer NOT NULL DEFAULT 0,
  in_quality_control integer NOT NULL DEFAULT 0,
  incoming           integer NOT NULL DEFAULT 0,
  safety_stock       integer NOT NULL DEFAULT 0,
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_inventory_item UNIQUE (warehouse_id, variant_id),
  CONSTRAINT ck_inventory_item_positive CHECK (
    reserved >= 0 AND damaged >= 0 AND in_quality_control >= 0 AND incoming >= 0 AND safety_stock >= 0
  ),
  -- Dernier rempart contre la survente.
  CONSTRAINT ck_inventory_item_no_oversell CHECK (reserved + damaged + in_quality_control <= on_hand)
);
CREATE INDEX ix_inventory_item_variant ON inventory_item (variant_id);

CREATE TABLE stock_reservation (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cart_id         uuid NOT NULL REFERENCES cart (id) ON DELETE RESTRICT,
  variant_id      uuid NOT NULL REFERENCES product_variant (id) ON DELETE RESTRICT,
  warehouse_id    uuid NOT NULL REFERENCES warehouse (id) ON DELETE RESTRICT,
  qty             integer NOT NULL,
  state           text NOT NULL DEFAULT 'held',
  expires_at      timestamptz NOT NULL,
  idempotency_key text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_stock_reservation_key UNIQUE (idempotency_key),
  CONSTRAINT ck_stock_reservation_qty CHECK (qty > 0),
  CONSTRAINT ck_stock_reservation_state CHECK (state IN ('held', 'converted', 'released', 'expired')),
  CONSTRAINT ck_stock_reservation_expiry CHECK (expires_at > created_at)
);
CREATE INDEX ix_stock_reservation_expiry ON stock_reservation (expires_at) WHERE state = 'held';
CREATE INDEX ix_stock_reservation_variant ON stock_reservation (variant_id, state);
CREATE INDEX ix_stock_reservation_cart ON stock_reservation (cart_id);
CREATE INDEX ix_stock_reservation_warehouse ON stock_reservation (warehouse_id);

CREATE TABLE inventory_movement (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id         uuid NOT NULL REFERENCES inventory_item (id) ON DELETE RESTRICT,
  kind            text NOT NULL,
  qty             integer NOT NULL,
  reason          text NOT NULL,
  actor_id        uuid,
  reservation_id  uuid REFERENCES stock_reservation (id) ON DELETE RESTRICT,
  idempotency_key text,
  occurred_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_inventory_movement_key UNIQUE (idempotency_key),
  CONSTRAINT ck_inventory_movement_kind CHECK (kind IN ('in', 'out', 'reserve', 'release', 'adjust', 'transfer')),
  CONSTRAINT ck_inventory_movement_qty CHECK (qty <> 0)
);
CREATE INDEX ix_inventory_movement_item ON inventory_movement (item_id, occurred_at);
CREATE INDEX ix_inventory_movement_reservation ON inventory_movement (reservation_id);

GRANT SELECT, INSERT, UPDATE ON warehouse, inventory_item, stock_reservation TO fanours_app;
GRANT SELECT, INSERT ON inventory_movement TO fanours_app;
