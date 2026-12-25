-- Codes promo. Créer ou modifier un coupon change un prix : double contrôle, comme les paliers.
-- Le désactiver reste possible à une seule personne.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

CREATE TABLE coupon (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code               text NOT NULL,
  kind               text NOT NULL,
  percent_bps        integer,
  amount             numeric(18, 4),
  -- Exigée pour un montant fixe ou un minimum : aucune conversion implicite.
  currency           char(3) REFERENCES currency (code) ON DELETE RESTRICT,
  min_amount         numeric(18, 4),
  starts_at          timestamptz,
  ends_at            timestamptz,
  max_redemptions    integer,
  redeemed_count     integer NOT NULL DEFAULT 0,
  is_active          boolean NOT NULL DEFAULT true,
  revision           integer NOT NULL DEFAULT 1,
  approval_id        uuid REFERENCES admin_action_approval (id) ON DELETE RESTRICT,
  closed_approval_id uuid REFERENCES admin_action_approval (id) ON DELETE RESTRICT,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_coupon_code UNIQUE (code),
  CONSTRAINT ck_coupon_code CHECK (code ~ '^[A-Z0-9_-]{3,32}$'),
  CONSTRAINT ck_coupon_kind CHECK (kind IN ('percent', 'fixed')),
  CONSTRAINT ck_coupon_value CHECK (
    (kind = 'percent') = (percent_bps IS NOT NULL)
    AND (kind = 'fixed') = (amount IS NOT NULL)
    AND percent_bps BETWEEN 1 AND 10000 AND amount > 0 AND min_amount > 0
    AND ((amount IS NULL AND min_amount IS NULL) OR currency IS NOT NULL)
  ),
  CONSTRAINT ck_coupon_window CHECK (ends_at > starts_at),
  CONSTRAINT ck_coupon_usage CHECK (max_redemptions > 0 AND redeemed_count >= 0)
);
CREATE INDEX ix_coupon_approval ON coupon (approval_id);
CREATE INDEX ix_coupon_closed_approval ON coupon (closed_approval_id);
CREATE INDEX ix_coupon_created ON coupon (created_at, id);

CREATE TABLE coupon_redemption (
  order_id    uuid PRIMARY KEY REFERENCES orders (id) ON DELETE RESTRICT,
  coupon_id   uuid NOT NULL REFERENCES coupon (id) ON DELETE RESTRICT,
  user_id     uuid NOT NULL REFERENCES "user" (id) ON DELETE RESTRICT,
  amount      numeric(18, 4) NOT NULL,
  currency    char(3) NOT NULL REFERENCES currency (code) ON DELETE RESTRICT,
  released_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_coupon_redemption_amount CHECK (amount >= 0)
);
CREATE INDEX ix_coupon_redemption_coupon ON coupon_redemption (coupon_id);
CREATE INDEX ix_coupon_redemption_user ON coupon_redemption (user_id);

CREATE OR REPLACE FUNCTION guard_coupon_change() RETURNS trigger AS $$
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
  ELSIF OLD.is_active AND NOT NEW.is_active
    AND ROW(NEW.code, NEW.kind, NEW.percent_bps, NEW.amount, NEW.currency, NEW.min_amount,
            NEW.starts_at, NEW.ends_at, NEW.max_redemptions)
        IS NOT DISTINCT FROM
        ROW(OLD.code, OLD.kind, OLD.percent_bps, OLD.amount, OLD.currency, OLD.min_amount,
            OLD.starts_at, OLD.ends_at, OLD.max_redemptions) THEN
    RETURN NEW;
  ELSE
    approval := NEW.closed_approval_id;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.admin_action_approval a
     WHERE a.id = approval AND a.kind = 'price_tier_change'
       AND a.approval_status = 'executed' AND a.executed_at >= now()
  ) THEN
    RAISE EXCEPTION 'coupon : changement sans approbation executee';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp;

-- Le compteur d'usage n'est pas listé : il avance sans approbation.
CREATE TRIGGER trg_coupon_guard
  BEFORE INSERT OR UPDATE OF code, kind, percent_bps, amount, currency, min_amount, starts_at,
    ends_at, max_redemptions, is_active ON coupon
  FOR EACH ROW EXECUTE FUNCTION public.guard_coupon_change();

GRANT SELECT, INSERT ON coupon, coupon_redemption TO fanours_app;
GRANT UPDATE (code, kind, percent_bps, amount, currency, min_amount, starts_at, ends_at,
  max_redemptions, redeemed_count, is_active, revision, closed_approval_id, updated_at)
  ON coupon TO fanours_app;
GRANT UPDATE (released_at) ON coupon_redemption TO fanours_app;
