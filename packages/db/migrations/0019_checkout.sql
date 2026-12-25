-- Panier invité, adresses, tarifs de transport, demandes de devis. Commandes et
-- événements de paiement immuables. Prix, règles et coupons liés au contenu approuvé.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

-- Panier invité : reconnu par l'empreinte d'un jeton en cookie. Fermé dès la commande.
ALTER TABLE cart ADD COLUMN token_hash text;
ALTER TABLE cart ADD COLUMN sales_mode text NOT NULL DEFAULT 'wholesale';
ALTER TABLE cart ADD COLUMN closed_at timestamptz;
ALTER TABLE cart ADD CONSTRAINT ck_cart_sales_mode CHECK (sales_mode IN ('wholesale', 'retail'));
ALTER TABLE cart ADD CONSTRAINT uq_cart_token UNIQUE (token_hash);
CREATE UNIQUE INDEX uq_cart_open_user ON cart (user_id) WHERE closed_at IS NULL;

CREATE TABLE address (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
  kind        text NOT NULL,
  recipient   text NOT NULL,
  company     text,
  line1       text NOT NULL,
  line2       text,
  postal_code text,
  city        text NOT NULL,
  region      text,
  country     char(2) NOT NULL,
  phone       text NOT NULL,
  is_default  boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_address_kind CHECK (kind IN ('shipping', 'billing')),
  CONSTRAINT ck_address_country CHECK (country ~ '^[A-Z]{2}$')
);
CREATE INDEX ix_address_user ON address (user_id, kind);
CREATE UNIQUE INDEX uq_address_default ON address (user_id, kind) WHERE is_default;

-- Un pays sans tarif en vigueur n'a pas de total ferme : devis seulement.
CREATE TABLE shipping_rate (
  country        char(2) NOT NULL,
  currency       char(3) NOT NULL REFERENCES currency (code) ON DELETE RESTRICT,
  incoterm       text NOT NULL DEFAULT 'DAP',
  base_amount    numeric(18, 4) NOT NULL,
  per_kg_amount  numeric(18, 4) NOT NULL DEFAULT 0,
  min_days       integer NOT NULL,
  max_days       integer NOT NULL,
  is_active      boolean NOT NULL DEFAULT true,
  PRIMARY KEY (country, currency),
  CONSTRAINT ck_shipping_rate_country CHECK (country ~ '^[A-Z]{2}$'),
  CONSTRAINT ck_shipping_rate_incoterm CHECK (incoterm IN ('DAP', 'DDP')),
  CONSTRAINT ck_shipping_rate_amounts CHECK (base_amount >= 0 AND per_kg_amount >= 0),
  CONSTRAINT ck_shipping_rate_days CHECK (min_days >= 0 AND max_days >= min_days)
);

CREATE SEQUENCE quote_number_seq;
CREATE TABLE quote_request (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number          text NOT NULL,
  user_id         uuid NOT NULL REFERENCES "user" (id) ON DELETE RESTRICT,
  status          text NOT NULL DEFAULT 'submitted',
  snapshot        jsonb NOT NULL,
  idempotency_key text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_quote_request_number UNIQUE (number),
  CONSTRAINT uq_quote_request_key UNIQUE (idempotency_key),
  CONSTRAINT ck_quote_request_status CHECK (status IN ('submitted', 'closed'))
);
CREATE INDEX ix_quote_request_user ON quote_request (user_id, created_at);

GRANT SELECT, INSERT, UPDATE, DELETE ON address TO fanours_app;
GRANT SELECT ON shipping_rate TO fanours_app;
GRANT SELECT, INSERT ON quote_request TO fanours_app;
GRANT USAGE ON SEQUENCE quote_number_seq TO fanours_app;

-- Le contenu d'une commande ne se réécrit pas : seuls le statut et les montants encaissés bougent.
REVOKE UPDATE ON orders FROM fanours_app;
GRANT UPDATE (status, paid_at, refunded_amount, updated_at) ON orders TO fanours_app;

-- Événement de paiement : jamais supprimé ; seul son traitement s'écrit, une fois.
REVOKE UPDATE ON payment_event FROM fanours_app;
GRANT UPDATE (processed_at, processing_result) ON payment_event TO fanours_app;

CREATE OR REPLACE FUNCTION guard_payment_event() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.processed_at IS NOT NULL
     OR (to_jsonb(NEW) - 'processed_at' - 'processing_result')
        IS DISTINCT FROM (to_jsonb(OLD) - 'processed_at' - 'processing_result') THEN
    RAISE EXCEPTION 'payment_event : immuable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp;
CREATE TRIGGER trg_payment_event_guard
  BEFORE UPDATE OR DELETE ON payment_event
  FOR EACH ROW EXECUTE FUNCTION public.guard_payment_event();

-- Liste ISO 4217 des devises sans deux décimales, telle qu'Intl la donne à l'application.
CREATE OR REPLACE FUNCTION minor_units(value numeric, code text) RETURNS numeric AS $$
  SELECT value * CASE
    WHEN code IN ('AFN','ALL','BIF','CLP','DJF','GNF','IQD','IRR','ISK','JPY','KMF','KPW','KRW',
      'LAK','LBP','MGA','MMK','PYG','RSD','RWF','SLL','SOS','SYP','UGX','VND','VUV','XAF','XOF',
      'XPF','YER') THEN 1
    WHEN code IN ('BHD','JOD','KWD','LYD','OMR','TND') THEN 1000
    ELSE 100
  END
$$ LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp;

-- Instant JSON comparé à la milliseconde, comme le garde l'application.
CREATE OR REPLACE FUNCTION payload_instant(value text) RETURNS timestamptz AS $$
  SELECT date_trunc('milliseconds', value::timestamptz)
$$ LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp;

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
      AND NEW.customer_id = (p ->> 'customerId')::uuid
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

CREATE OR REPLACE FUNCTION guard_trade_change() RETURNS trigger AS $$
DECLARE
  row_data jsonb := to_jsonb(NEW);
  approval uuid;
  approver uuid;
  p jsonb;
  v jsonb;
  ok boolean;
BEGIN
  IF pg_has_role(
    current_user, (SELECT relowner FROM pg_catalog.pg_class WHERE oid = TG_RELID), 'MEMBER'
  ) THEN
    RETURN NEW;
  END IF;
  approval := (row_data ->> CASE WHEN TG_OP = 'INSERT' THEN 'approval_id' ELSE TG_ARGV[1] END)::uuid;
  SELECT a.approved_by, a.payload INTO approver, p FROM public.admin_action_approval a
   WHERE a.id = approval AND a.kind = TG_ARGV[0]
     AND a.approval_status = 'executed' AND a.executed_at >= now();
  IF NOT FOUND THEN
    RAISE EXCEPTION '% : changement sans approbation executee', TG_TABLE_NAME;
  END IF;
  -- Une règle « validée » porte le nom de la seconde personne, pas celui du demandeur.
  IF TG_OP = 'INSERT' AND row_data ->> 'certainty' = 'validated'
     AND (row_data ->> 'validated_by')::uuid IS DISTINCT FROM approver THEN
    RAISE EXCEPTION '% : validateur different de l approbateur', TG_TABLE_NAME;
  END IF;

  IF TG_TABLE_NAME = 'trade_country' THEN
    ok := NEW.code = p ->> 'code'
      AND NEW.sales_status = p ->> 'salesStatus'
      AND to_jsonb(NEW.required_rule_types) = p -> 'requiredRuleTypes';
  ELSIF TG_TABLE_NAME = 'trade_rule' THEN
    IF TG_OP = 'INSERT' THEN
      ok := p ->> 'action' = 'create_rule'
        AND NEW.is_active
        AND NEW.key = p ->> 'key'
        AND NEW.country_code = p ->> 'countryCode'
        AND NEW.rule_type = p ->> 'ruleType'
        AND NEW.scope = p ->> 'scope'
        AND NEW.category_id IS NOT DISTINCT FROM (p ->> 'categoryId')::uuid
        AND NEW.product_id IS NOT DISTINCT FROM (p ->> 'productId')::uuid
        AND NEW.hs_prefix IS NOT DISTINCT FROM p ->> 'hsPrefix'
        AND NEW.priority = (p ->> 'priority')::integer;
    ELSE
      ok := p ->> 'action' = 'retire_rule' AND NEW.id = (p ->> 'ruleId')::uuid
        AND NOT NEW.is_active;
    END IF;
  ELSE
    v := p -> 'version';
    ok := (p ->> 'action' = 'add_version' AND NEW.trade_rule_id = (p ->> 'ruleId')::uuid)
      OR (p ->> 'action' = 'create_rule' AND TG_OP = 'INSERT' AND EXISTS (
            SELECT 1 FROM public.trade_rule r
             WHERE r.id = NEW.trade_rule_id AND r.key = p ->> 'key'));
    IF ok AND TG_OP = 'INSERT' THEN
      ok := NEW.valid_from = public.payload_instant(v ->> 'validFrom')
        AND NEW.valid_to IS NOT DISTINCT FROM public.payload_instant(v ->> 'validTo')
        AND NEW.calculation_mode = v ->> 'calculationMode'
        AND NEW.taxable_base = v ->> 'taxableBase'
        AND NEW.rate_bps IS NOT DISTINCT FROM (v ->> 'rateBps')::integer
        AND NEW.rate_low_bps IS NOT DISTINCT FROM (v ->> 'rateLowBps')::integer
        AND NEW.rate_high_bps IS NOT DISTINCT FROM (v ->> 'rateHighBps')::integer
        AND NEW.currency::text IS NOT DISTINCT FROM v ->> 'currency'
        AND public.minor_units(NEW.amount, NEW.currency::text)
            IS NOT DISTINCT FROM (v ->> 'amountMinor')::numeric
        AND public.minor_units(NEW.threshold_amount, NEW.currency::text)
            IS NOT DISTINCT FROM (v ->> 'thresholdMinor')::numeric
        AND NEW.certainty = v ->> 'certainty'
        AND NEW.note IS NOT DISTINCT FROM v ->> 'note'
        AND NEW.source_url = v ->> 'sourceUrl'
        AND NEW.source_authority = v ->> 'sourceAuthority'
        AND NEW.source_title = v ->> 'sourceTitle'
        AND NEW.source_consulted_at = (v ->> 'sourceConsultedAt')::date
        AND NEW.review_due_at IS NOT DISTINCT FROM public.payload_instant(v ->> 'reviewDueAt');
    ELSIF ok THEN
      -- Fermeture : jamais au-delà du début de la version approuvée.
      ok := NEW.valid_to = greatest(public.payload_instant(v ->> 'validFrom'), NEW.valid_from);
    END IF;
  END IF;
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION '% : contenu different de la demande approuvee', TG_TABLE_NAME;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp;

CREATE OR REPLACE FUNCTION guard_coupon_change() RETURNS trigger AS $$
DECLARE
  approval uuid;
  p jsonb;
  disabling boolean := false;
BEGIN
  IF pg_has_role(
    current_user, (SELECT relowner FROM pg_catalog.pg_class WHERE oid = TG_RELID), 'MEMBER'
  ) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    disabling := OLD.is_active AND NOT NEW.is_active
      AND ROW(NEW.code, NEW.kind, NEW.percent_bps, NEW.amount, NEW.currency, NEW.min_amount,
              NEW.starts_at, NEW.ends_at, NEW.max_redemptions)
          IS NOT DISTINCT FROM
          ROW(OLD.code, OLD.kind, OLD.percent_bps, OLD.amount, OLD.currency, OLD.min_amount,
              OLD.starts_at, OLD.ends_at, OLD.max_redemptions);
  END IF;
  IF disabling THEN
    RETURN NEW;
  END IF;
  approval := CASE WHEN TG_OP = 'INSERT' THEN NEW.approval_id ELSE NEW.closed_approval_id END;
  SELECT a.payload INTO p FROM public.admin_action_approval a
   WHERE a.id = approval AND a.kind = 'price_tier_change'
     AND a.approval_status = 'executed' AND a.executed_at >= now();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'coupon : changement sans approbation executee';
  END IF;
  IF (
    (TG_OP = 'INSERT' AND p ->> 'action' = 'create_coupon' AND NEW.is_active
      AND NEW.redeemed_count = 0)
    OR (TG_OP = 'UPDATE' AND p ->> 'action' = 'update_coupon'
      AND NEW.id = (p ->> 'couponId')::uuid AND NEW.is_active = (p ->> 'isActive')::boolean)
  ) IS NOT TRUE OR (
    NEW.code = p ->> 'code'
    AND NEW.kind = p ->> 'kind'
    AND NEW.percent_bps IS NOT DISTINCT FROM (p ->> 'percentBps')::integer
    AND NEW.currency::text IS NOT DISTINCT FROM p ->> 'currency'
    AND public.minor_units(NEW.amount, NEW.currency::text)
        IS NOT DISTINCT FROM (p ->> 'amountMinor')::numeric
    AND public.minor_units(NEW.min_amount, NEW.currency::text)
        IS NOT DISTINCT FROM (p ->> 'minAmountMinor')::numeric
    AND NEW.starts_at IS NOT DISTINCT FROM public.payload_instant(p ->> 'startsAt')
    AND NEW.ends_at IS NOT DISTINCT FROM public.payload_instant(p ->> 'endsAt')
    AND NEW.max_redemptions IS NOT DISTINCT FROM (p ->> 'maxRedemptions')::integer
  ) IS NOT TRUE THEN
    RAISE EXCEPTION 'coupon : contenu different de la demande approuvee';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp;
