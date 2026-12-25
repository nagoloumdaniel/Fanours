-- 0010_cart.sql
-- Panier serveur (services en lot suivant).
SET lock_timeout = '3s';
SET statement_timeout = '30s';

CREATE TABLE cart (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid REFERENCES "user" (id) ON DELETE CASCADE,
  currency   char(3) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_cart_currency CHECK (currency ~ '^[A-Z]{3}$')
);
CREATE INDEX ix_cart_user ON cart (user_id);

CREATE TABLE cart_item (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cart_id         uuid NOT NULL REFERENCES cart (id) ON DELETE CASCADE,
  variant_id      uuid NOT NULL REFERENCES product_variant (id) ON DELETE RESTRICT,
  qty             integer NOT NULL,
  price_snapshot  jsonb NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_cart_item UNIQUE (cart_id, variant_id),
  CONSTRAINT uq_cart_item_key UNIQUE (idempotency_key),
  CONSTRAINT ck_cart_item_qty CHECK (qty > 0)
);
CREATE INDEX ix_cart_item_variant ON cart_item (variant_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON cart, cart_item TO fanours_app;
