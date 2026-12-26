-- 0038_stock_count.sql
-- Seuil de réapprovisionnement et inventaire physique. Un écart est gardé, jamais appliqué seul.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

ALTER TABLE inventory_item ADD COLUMN reorder_point integer NOT NULL DEFAULT 0;
ALTER TABLE inventory_item ADD CONSTRAINT ck_inventory_item_reorder CHECK (reorder_point >= 0);

CREATE TABLE stock_count (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  warehouse_id uuid NOT NULL REFERENCES warehouse (id) ON DELETE RESTRICT,
  status       text NOT NULL DEFAULT 'open',
  started_by   uuid NOT NULL REFERENCES "user" (id) ON DELETE RESTRICT,
  started_at   timestamptz NOT NULL DEFAULT now(),
  closed_by    uuid REFERENCES "user" (id) ON DELETE RESTRICT,
  closed_at    timestamptz,
  CONSTRAINT ck_stock_count_status CHECK (status IN ('open', 'closed')),
  CONSTRAINT ck_stock_count_closed CHECK ((status = 'closed') = (closed_at IS NOT NULL))
);
-- Un seul inventaire ouvert par entrepôt.
CREATE UNIQUE INDEX uq_stock_count_open ON stock_count (warehouse_id) WHERE status = 'open';

CREATE TABLE stock_count_line (
  count_id uuid NOT NULL REFERENCES stock_count (id) ON DELETE CASCADE,
  item_id  uuid NOT NULL REFERENCES inventory_item (id) ON DELETE RESTRICT,
  expected integer NOT NULL,
  counted  integer NOT NULL,
  PRIMARY KEY (count_id, item_id),
  CONSTRAINT ck_stock_count_line_counted CHECK (counted >= 0)
);
CREATE INDEX ix_stock_count_line_item ON stock_count_line (item_id);

GRANT SELECT, INSERT, UPDATE ON stock_count, stock_count_line TO fanours_app;
