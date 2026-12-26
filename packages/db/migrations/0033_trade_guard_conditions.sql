-- Le déclencheur douanier de 0019 ne comparait pas les colonnes ajoutées par 0023
-- et 0024 : elles pouvaient différer de la demande approuvée.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

CREATE OR REPLACE FUNCTION guard_trade_change() RETURNS trigger AS $$
DECLARE
  row_data jsonb := to_jsonb(NEW);
  approval uuid;
  approver uuid;
  p jsonb;
  v jsonb;
  ok boolean;
  -- Valeurs avant écriture ; à la création, les défauts des colonnes.
  kept jsonb := '{"incoterms": ["DAP"], "currencies": [], "restricted_categories": [],
    "required_documents": [], "tax_id_required": false}';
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
    IF TG_OP = 'UPDATE' THEN
      kept := to_jsonb(OLD);
    END IF;
    -- Un champ absent de la demande garde sa valeur.
    ok := ok
      AND row_data -> 'incoterms' = coalesce(p -> 'incoterms', kept -> 'incoterms')
      AND row_data -> 'currencies' = coalesce(p -> 'currencies', kept -> 'currencies')
      AND row_data -> 'restricted_categories'
          = coalesce(lower((p -> 'restrictedCategories')::text)::jsonb,
                     kept -> 'restricted_categories')
      AND row_data -> 'required_documents'
          = coalesce(p -> 'requiredDocuments', kept -> 'required_documents')
      AND NEW.tax_id_required
          = coalesce((p ->> 'taxIdRequired')::boolean, (kept ->> 'tax_id_required')::boolean)
      AND NEW.status_reason IS NOT DISTINCT FROM p ->> 'reason';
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
        AND NEW.priority = (p ->> 'priority')::integer
        AND NEW.sales_mode IS NOT DISTINCT FROM p ->> 'salesMode'
        AND NEW.incoterm IS NOT DISTINCT FROM p ->> 'incoterm';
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
