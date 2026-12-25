-- Pays de destination, règles douanières versionnées et alertes. Aucune règle n'est écrite en code.
-- L'application n'écrit une règle qu'avec une approbation exécutée dans la même transaction.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

-- La contrainte de 0003 est élargie : aucune valeur existante n'est retirée.
ALTER TABLE admin_action_approval DROP CONSTRAINT ck_approval_kind; -- migrate:contract
ALTER TABLE admin_action_approval ADD CONSTRAINT ck_approval_kind CHECK (kind IN (
  'refund', 'financial_export', 'price_tier_change', 'role_change',
  'country_suspension', 'trade_rule_change'
));

-- Un pays absent de cette table est traité sur devis.
CREATE TABLE trade_country (
  code                char(2) PRIMARY KEY,
  sales_status        text NOT NULL DEFAULT 'quote_only',
  -- Sans une règle validée pour chacun de ces types, aucun total n'est annoncé.
  required_rule_types text[] NOT NULL DEFAULT '{vat,duty}',
  revision            integer NOT NULL DEFAULT 1,
  approval_id         uuid REFERENCES admin_action_approval (id) ON DELETE RESTRICT,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_trade_country_code CHECK (code ~ '^[A-Z]{2}$'),
  CONSTRAINT ck_trade_country_status CHECK (sales_status IN ('open', 'quote_only', 'blocked')),
  CONSTRAINT ck_trade_country_required CHECK (
    cardinality(required_rule_types) > 0
    AND required_rule_types <@ ARRAY['vat', 'duty']::text[]
  )
);
CREATE INDEX ix_trade_country_approval ON trade_country (approval_id);

CREATE TABLE trade_rule (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key                text NOT NULL,
  country_code       char(2) NOT NULL,
  rule_type          text NOT NULL,
  scope              text NOT NULL,
  category_id        uuid REFERENCES category (id) ON DELETE RESTRICT,
  product_id         uuid REFERENCES product (id) ON DELETE RESTRICT,
  hs_prefix          text,
  priority           integer NOT NULL DEFAULT 100,
  is_active          boolean NOT NULL DEFAULT true,
  approval_id        uuid REFERENCES admin_action_approval (id) ON DELETE RESTRICT,
  closed_approval_id uuid REFERENCES admin_action_approval (id) ON DELETE RESTRICT,
  created_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_trade_rule_key UNIQUE (key),
  CONSTRAINT ck_trade_rule_country CHECK (country_code ~ '^[A-Z]{2}$'),
  CONSTRAINT ck_trade_rule_type CHECK (
    rule_type IN ('vat', 'duty', 'flat_fee', 'prohibition', 'license', 'documentation')
  ),
  CONSTRAINT ck_trade_rule_scope CHECK (scope IN ('global', 'category', 'hs_prefix', 'product')),
  CONSTRAINT ck_trade_rule_target CHECK (
    (scope = 'category') = (category_id IS NOT NULL)
    AND (scope = 'product') = (product_id IS NOT NULL)
    AND (scope = 'hs_prefix') = (hs_prefix IS NOT NULL)
  ),
  CONSTRAINT ck_trade_rule_hs CHECK (hs_prefix ~ '^[0-9]{2,10}$')
);
CREATE INDEX ix_trade_rule_country ON trade_rule (country_code, rule_type);
CREATE INDEX ix_trade_rule_category ON trade_rule (category_id);
CREATE INDEX ix_trade_rule_product ON trade_rule (product_id);
CREATE INDEX ix_trade_rule_approval ON trade_rule (approval_id);
CREATE INDEX ix_trade_rule_closed_approval ON trade_rule (closed_approval_id);

CREATE TABLE trade_rule_version (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trade_rule_id       uuid NOT NULL REFERENCES trade_rule (id) ON DELETE RESTRICT,
  version_no          integer NOT NULL,
  valid_from          timestamptz NOT NULL,
  valid_to            timestamptz,
  calculation_mode    text NOT NULL,
  taxable_base        text NOT NULL DEFAULT 'goods',
  rate_bps            integer,
  rate_low_bps        integer,
  rate_high_bps       integer,
  amount              numeric(18, 4),
  threshold_amount    numeric(18, 4),
  currency            char(3) REFERENCES currency (code) ON DELETE RESTRICT,
  certainty           text NOT NULL DEFAULT 'incomplete',
  note                text,
  source_url          text NOT NULL,
  source_authority    text NOT NULL,
  source_title        text NOT NULL,
  source_consulted_at date NOT NULL,
  validated_by        uuid REFERENCES "user" (id) ON DELETE RESTRICT,
  validated_at        timestamptz,
  review_due_at       timestamptz,
  approval_id         uuid REFERENCES admin_action_approval (id) ON DELETE RESTRICT,
  closed_approval_id  uuid REFERENCES admin_action_approval (id) ON DELETE RESTRICT,
  created_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_trade_rule_version UNIQUE (trade_rule_id, version_no),
  CONSTRAINT ck_trade_rule_version_no CHECK (version_no > 0),
  CONSTRAINT ck_trade_rule_version_validity CHECK (valid_to >= valid_from),
  CONSTRAINT ck_trade_rule_version_mode CHECK (
    calculation_mode IN ('percentage', 'flat_amount', 'per_unit', 'deferred_to_carrier', 'none')
  ),
  CONSTRAINT ck_trade_rule_version_base CHECK (
    taxable_base IN ('goods', 'goods_shipping', 'goods_shipping_insurance', 'goods_shipping_duty')
  ),
  CONSTRAINT ck_trade_rule_version_rate CHECK (
    (calculation_mode = 'percentage') = (rate_bps IS NOT NULL)
    AND rate_bps BETWEEN 0 AND 100000
    AND (rate_low_bps IS NULL) = (rate_high_bps IS NULL)
    AND rate_low_bps >= 0 AND rate_low_bps <= rate_bps AND rate_high_bps >= rate_bps
  ),
  CONSTRAINT ck_trade_rule_version_amount CHECK (
    (calculation_mode IN ('flat_amount', 'per_unit')) = (amount IS NOT NULL)
    AND amount >= 0 AND threshold_amount >= 0
    AND ((amount IS NULL AND threshold_amount IS NULL) OR currency IS NOT NULL)
  ),
  CONSTRAINT ck_trade_rule_version_certainty CHECK (
    certainty IN ('validated', 'estimated', 'specialist_review', 'incomplete')
  ),
  CONSTRAINT ck_trade_rule_version_validated CHECK (
    certainty <> 'validated' OR (validated_by IS NOT NULL AND validated_at IS NOT NULL)
  ),
  CONSTRAINT ck_trade_rule_version_source CHECK (source_url ~ '^https://'),
  -- Deux versions d'une règle ne se chevauchent jamais.
  CONSTRAINT ex_trade_rule_version_overlap EXCLUDE USING gist (
    trade_rule_id WITH =,
    tstzrange(valid_from, valid_to) WITH &&
  )
);
CREATE INDEX ix_trade_rule_version_review ON trade_rule_version (review_due_at);
CREATE INDEX ix_trade_rule_version_validator ON trade_rule_version (validated_by);
CREATE INDEX ix_trade_rule_version_approval ON trade_rule_version (approval_id);
CREATE INDEX ix_trade_rule_version_closed_approval ON trade_rule_version (closed_approval_id);

CREATE TABLE compliance_alert (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_id     uuid NOT NULL REFERENCES trade_rule (id) ON DELETE RESTRICT,
  kind        text NOT NULL,
  severity    text NOT NULL,
  status      text NOT NULL DEFAULT 'open',
  created_at  timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by uuid REFERENCES "user" (id) ON DELETE SET NULL,
  CONSTRAINT ck_compliance_alert_kind CHECK (kind IN ('expired_rule', 'review_due')),
  CONSTRAINT ck_compliance_alert_severity CHECK (severity IN ('warning', 'blocker')),
  CONSTRAINT ck_compliance_alert_status CHECK (
    status IN ('open', 'in_progress', 'resolved', 'dismissed')
  )
);
-- Une seule alerte ouverte par règle et par motif.
CREATE UNIQUE INDEX uq_compliance_alert_open ON compliance_alert (rule_id, kind)
  WHERE status IN ('open', 'in_progress');
CREATE INDEX ix_compliance_alert_status ON compliance_alert (status, created_at);
CREATE INDEX ix_compliance_alert_resolver ON compliance_alert (resolved_by);

-- TG_ARGV[0] : type de demande. TG_ARGV[1] : colonne d'approbation exigée à la mise à jour.
CREATE OR REPLACE FUNCTION guard_trade_change() RETURNS trigger AS $$
DECLARE
  row_data jsonb := to_jsonb(NEW);
  approval uuid;
  approver uuid;
BEGIN
  IF pg_has_role(
    current_user, (SELECT relowner FROM pg_catalog.pg_class WHERE oid = TG_RELID), 'MEMBER'
  ) THEN
    RETURN NEW;
  END IF;
  approval := (row_data ->> CASE WHEN TG_OP = 'INSERT' THEN 'approval_id' ELSE TG_ARGV[1] END)::uuid;
  SELECT a.approved_by INTO approver FROM public.admin_action_approval a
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
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp;

CREATE TRIGGER trg_trade_country_guard
  BEFORE INSERT OR UPDATE ON trade_country
  FOR EACH ROW EXECUTE FUNCTION public.guard_trade_change('country_suspension', 'approval_id');
CREATE TRIGGER trg_trade_rule_guard
  BEFORE INSERT OR UPDATE ON trade_rule
  FOR EACH ROW EXECUTE FUNCTION public.guard_trade_change('trade_rule_change', 'closed_approval_id');
CREATE TRIGGER trg_trade_rule_version_guard
  BEFORE INSERT OR UPDATE ON trade_rule_version
  FOR EACH ROW EXECUTE FUNCTION public.guard_trade_change('trade_rule_change', 'closed_approval_id');

GRANT SELECT, INSERT ON trade_country, trade_rule, trade_rule_version TO fanours_app;
GRANT UPDATE (sales_status, required_rule_types, revision, approval_id, updated_at)
  ON trade_country TO fanours_app;
GRANT UPDATE (is_active, closed_approval_id) ON trade_rule TO fanours_app;
GRANT UPDATE (valid_to, closed_approval_id) ON trade_rule_version TO fanours_app;
GRANT SELECT, INSERT ON compliance_alert TO fanours_app;
GRANT UPDATE (status, resolved_at, resolved_by) ON compliance_alert TO fanours_app;
