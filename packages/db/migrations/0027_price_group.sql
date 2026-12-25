-- Prix de groupe (cahier §8.4) : une règle vise un client ou un groupe tarifaire,
-- attribué à une entreprise par l'approbation à deux personnes.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

ALTER TABLE customer_price_rule ALTER COLUMN customer_id DROP NOT NULL; -- migrate:contract
ALTER TABLE customer_price_rule
  ADD COLUMN price_group text,
  ADD CONSTRAINT ck_customer_price_rule_group CHECK (price_group ~ '^[a-z0-9-]{1,40}$'),
  ADD CONSTRAINT ck_customer_price_rule_target
    CHECK ((customer_id IS NULL) <> (price_group IS NULL));
ALTER TABLE customer_price_rule DROP CONSTRAINT uq_customer_price_rule; -- migrate:contract
ALTER TABLE customer_price_rule ADD CONSTRAINT uq_customer_price_rule
  UNIQUE NULLS NOT DISTINCT
  (customer_id, price_group, product_id, variant_id, currency, min_qty, valid_from);
CREATE INDEX ix_customer_price_rule_group ON customer_price_rule (price_group, product_id);

-- La ligne doit viser la cible approuvée, client ou groupe.
CREATE OR REPLACE FUNCTION guard_price_change() RETURNS trigger AS $$
DECLARE
  approval uuid;
  p jsonb;
  ok boolean;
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
  SELECT a.payload INTO p FROM public.admin_action_approval a
   WHERE a.id = approval AND a.kind = 'price_tier_change'
     AND a.approval_status = 'executed' AND a.executed_at >= now();
  IF NOT FOUND THEN
    RAISE EXCEPTION '% : changement de prix sans approbation executee', TG_TABLE_NAME;
  END IF;

  -- La ligne doit être celle que la seconde personne a approuvée.
  IF TG_TABLE_NAME = 'price_tier' THEN
    ok := p ->> 'action' = 'replace_tiers'
      AND NEW.product_id = (p ->> 'productId')::uuid
      AND NEW.variant_id IS NOT DISTINCT FROM (p ->> 'variantId')::uuid
      AND NEW.channel = p ->> 'channel'
      AND NEW.currency = p ->> 'currency';
    IF ok AND TG_OP = 'INSERT' THEN
      ok := NEW.valid_from = now() AND NEW.valid_to IS NULL AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(p -> 'tiers') t
         WHERE (t ->> 'minQty')::integer = NEW.min_qty
           AND (t ->> 'maxQty')::integer IS NOT DISTINCT FROM NEW.max_qty
           AND (t ->> 'unitAmountMinor')::numeric
               = public.minor_units(NEW.unit_price, NEW.currency::text));
    END IF;
  ELSIF TG_OP = 'INSERT' THEN
    ok := p ->> 'action' = 'customer_rule'
      AND NEW.customer_id IS NOT DISTINCT FROM (p ->> 'customerId')::uuid
      AND NEW.price_group IS NOT DISTINCT FROM p ->> 'priceGroup'
      AND NEW.product_id = (p ->> 'productId')::uuid
      AND NEW.variant_id IS NOT DISTINCT FROM (p ->> 'variantId')::uuid
      AND NEW.currency = p ->> 'currency'
      AND NEW.min_qty = (p ->> 'minQty')::integer
      AND NEW.discount_bps IS NOT DISTINCT FROM (p ->> 'discountBps')::integer
      AND public.minor_units(NEW.unit_price, NEW.currency::text)
          IS NOT DISTINCT FROM (p ->> 'unitAmountMinor')::numeric
      AND NEW.priority = (p ->> 'priority')::integer
      AND NEW.valid_from = now()
      AND NEW.valid_to IS NOT DISTINCT FROM public.payload_instant(p ->> 'validTo');
  ELSE
    ok := p ->> 'action' = 'end_customer_rule' AND NEW.id = (p ->> 'ruleId')::uuid;
  END IF;
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION '% : contenu different de la demande approuvee', TG_TABLE_NAME;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp;
