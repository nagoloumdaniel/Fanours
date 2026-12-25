-- Un usage actif de coupon par compte, et une fermeture de prix datée par la base.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

CREATE UNIQUE INDEX ux_coupon_redemption_account ON coupon_redemption (coupon_id, user_id)
  WHERE released_at IS NULL;

-- L'application ne choisit pas la date de fin, et ne rouvre pas une ligne close.
CREATE OR REPLACE FUNCTION guard_price_close() RETURNS trigger AS $$
BEGIN
  IF pg_has_role(
    current_user, (SELECT relowner FROM pg_catalog.pg_class WHERE oid = TG_RELID), 'MEMBER'
  ) THEN
    RETURN NEW;
  END IF;
  IF OLD.valid_to IS NOT NULL AND OLD.valid_to <= now() THEN
    RAISE EXCEPTION '% : ligne deja close', TG_TABLE_NAME;
  END IF;
  NEW.valid_to := greatest(now(), OLD.valid_from);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp;

CREATE TRIGGER trg_price_tier_close
  BEFORE UPDATE ON price_tier
  FOR EACH ROW EXECUTE FUNCTION public.guard_price_close();
CREATE TRIGGER trg_customer_price_rule_close
  BEFORE UPDATE ON customer_price_rule
  FOR EACH ROW EXECUTE FUNCTION public.guard_price_close();
