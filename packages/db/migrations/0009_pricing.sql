-- 0009_pricing.sql
-- Paliers et règles client. L'application n'écrit un prix qu'avec une approbation exécutée dans la même transaction.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

CREATE TABLE price_tier (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id         uuid NOT NULL REFERENCES product (id) ON DELETE CASCADE,
  variant_id         uuid,
  channel            text NOT NULL,
  currency           char(3) NOT NULL,
  min_qty            integer NOT NULL,
  max_qty            integer,
  unit_price         numeric(18, 4) NOT NULL,
  valid_from         timestamptz NOT NULL DEFAULT now(),
  valid_to           timestamptz,
  approval_id        uuid REFERENCES admin_action_approval (id) ON DELETE RESTRICT,
  closed_approval_id uuid REFERENCES admin_action_approval (id) ON DELETE RESTRICT,
  created_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_price_tier_variant FOREIGN KEY (product_id, variant_id)
    REFERENCES product_variant (product_id, id) ON DELETE CASCADE,
  CONSTRAINT ck_price_tier_channel CHECK (channel IN ('wholesale', 'retail')),
  CONSTRAINT ck_price_tier_currency CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT ck_price_tier_price CHECK (unit_price > 0),
  CONSTRAINT ck_price_tier_range CHECK (min_qty > 0 AND max_qty >= min_qty),
  CONSTRAINT ck_price_tier_validity CHECK (valid_to >= valid_from),
  -- Deux paliers ne se chevauchent jamais, ni en quantité ni dans le temps.
  CONSTRAINT ex_price_tier_overlap EXCLUDE USING gist (
    product_id WITH =,
    (COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::uuid)) WITH =,
    channel WITH =,
    currency WITH =,
    int4range(min_qty, max_qty, '[]') WITH &&,
    tstzrange(valid_from, valid_to) WITH &&
  )
);
CREATE INDEX ix_price_tier_lookup ON price_tier (product_id, channel, currency, valid_from);
CREATE INDEX ix_price_tier_approval ON price_tier (approval_id);
CREATE INDEX ix_price_tier_closed_approval ON price_tier (closed_approval_id);

CREATE TABLE customer_price_rule (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id        uuid NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
  product_id         uuid NOT NULL REFERENCES product (id) ON DELETE CASCADE,
  variant_id         uuid,
  min_qty            integer NOT NULL DEFAULT 1,
  unit_price         numeric(18, 4),
  discount_bps       integer,
  currency           char(3) NOT NULL,
  priority           integer NOT NULL DEFAULT 3,
  approval_id        uuid REFERENCES admin_action_approval (id) ON DELETE RESTRICT,
  closed_approval_id uuid REFERENCES admin_action_approval (id) ON DELETE RESTRICT,
  valid_from         timestamptz NOT NULL DEFAULT now(),
  valid_to           timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_customer_price_rule_variant FOREIGN KEY (product_id, variant_id)
    REFERENCES product_variant (product_id, id) ON DELETE CASCADE,
  CONSTRAINT uq_customer_price_rule
    UNIQUE NULLS NOT DISTINCT (customer_id, product_id, variant_id, currency, min_qty, valid_from),
  CONSTRAINT ck_customer_price_rule_value CHECK ((unit_price IS NULL) <> (discount_bps IS NULL)),
  CONSTRAINT ck_customer_price_rule_price CHECK (unit_price > 0),
  CONSTRAINT ck_customer_price_rule_discount CHECK (discount_bps BETWEEN 1 AND 9999),
  CONSTRAINT ck_customer_price_rule_qty CHECK (min_qty > 0),
  CONSTRAINT ck_customer_price_rule_currency CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT ck_customer_price_rule_validity CHECK (valid_to >= valid_from)
);
CREATE INDEX ix_customer_price_rule_lookup ON customer_price_rule (customer_id, product_id);
CREATE INDEX ix_customer_price_rule_product ON customer_price_rule (product_id);

-- executed_at >= now() : l'approbation a été consommée dans cette transaction, pas avant.
CREATE OR REPLACE FUNCTION guard_price_change() RETURNS trigger AS $$
DECLARE
  approval uuid;
BEGIN
  IF pg_has_role(
    current_user, (SELECT relowner FROM pg_catalog.pg_class WHERE oid = TG_RELID), 'MEMBER'
  ) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    approval := NEW.approval_id;
  ELSE
    approval := NEW.closed_approval_id;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.admin_action_approval a
     WHERE a.id = approval AND a.kind = 'price_tier_change'
       AND a.approval_status = 'executed' AND a.executed_at >= now()
  ) THEN
    RAISE EXCEPTION '% : changement de prix sans approbation executee', TG_TABLE_NAME;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp;

CREATE TRIGGER trg_price_tier_guard
  BEFORE INSERT OR UPDATE ON price_tier
  FOR EACH ROW EXECUTE FUNCTION public.guard_price_change();
CREATE TRIGGER trg_customer_price_rule_guard
  BEFORE INSERT OR UPDATE ON customer_price_rule
  FOR EACH ROW EXECUTE FUNCTION public.guard_price_change();

-- Un prix ne se corrige pas : on ferme l'ancien et on en crée un nouveau.
GRANT SELECT, INSERT ON price_tier, customer_price_rule TO fanours_app;
GRANT UPDATE (valid_to, closed_approval_id) ON price_tier, customer_price_rule TO fanours_app;
