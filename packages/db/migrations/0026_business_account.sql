-- Profil professionnel : justificatifs, revue humaine, approbation à deux personnes.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

-- La contrainte de 0021 est élargie : aucune valeur existante n'est retirée.
ALTER TABLE admin_action_approval DROP CONSTRAINT ck_approval_kind; -- migrate:contract
ALTER TABLE admin_action_approval ADD CONSTRAINT ck_approval_kind CHECK (kind IN (
  'refund', 'financial_export', 'price_tier_change', 'role_change',
  'country_suspension', 'trade_rule_change', 'product_compliance_change',
  'business_verification'
));

-- shortcut: un compte par entreprise ; ajouter une table de membres quand une
-- entreprise demandera plusieurs acheteurs.
CREATE TABLE business_account (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
  legal_name     text NOT NULL,
  trade_name     text,
  country        char(2) NOT NULL,
  address        text NOT NULL,
  tax_id         text,
  phone          text NOT NULL,
  contact_role   text NOT NULL,
  status         text NOT NULL DEFAULT 'pending',
  price_group    text,
  review_note    text,
  info_requested boolean NOT NULL DEFAULT false,
  approval_id    uuid REFERENCES admin_action_approval (id) ON DELETE RESTRICT,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_business_account_user UNIQUE (user_id),
  CONSTRAINT ck_business_account_country CHECK (country ~ '^[A-Z]{2}$'),
  CONSTRAINT ck_business_account_status
    CHECK (status IN ('pending', 'approved', 'rejected', 'suspended')),
  CONSTRAINT ck_business_account_group CHECK (price_group ~ '^[a-z0-9-]{1,40}$'),
  CONSTRAINT ck_business_account_approved CHECK (status <> 'approved' OR approval_id IS NOT NULL)
);
CREATE INDEX ix_business_account_status ON business_account (status, updated_at);
CREATE INDEX ix_business_account_group ON business_account (price_group);
CREATE INDEX ix_business_account_approval ON business_account (approval_id);

-- Le fichier est chiffré sur un stockage privé ; la base n'en garde que la description.
CREATE TABLE business_document (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_account_id uuid NOT NULL REFERENCES business_account (id) ON DELETE CASCADE,
  kind                text NOT NULL,
  file_name           text NOT NULL,
  content_type        text NOT NULL,
  size_bytes          integer NOT NULL,
  sha256              char(64) NOT NULL,
  storage_key         text NOT NULL,
  scan_status         text NOT NULL,
  uploaded_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_business_document_content UNIQUE (business_account_id, sha256),
  CONSTRAINT uq_business_document_key UNIQUE (storage_key),
  CONSTRAINT ck_business_document_kind CHECK (kind IN
    ('company_registration', 'tax_certificate', 'import_license', 'power_of_attorney')),
  CONSTRAINT ck_business_document_type CHECK (content_type IN
    ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  CONSTRAINT ck_business_document_size CHECK (size_bytes BETWEEN 1 AND 10485760),
  CONSTRAINT ck_business_document_scan CHECK (scan_status IN ('not_scanned', 'clean'))
);
CREATE INDEX ix_business_document_sha ON business_document (sha256);

CREATE TABLE business_review_event (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_account_id uuid NOT NULL REFERENCES business_account (id) ON DELETE CASCADE,
  actor_id            uuid NOT NULL REFERENCES "user" (id) ON DELETE RESTRICT,
  action              text NOT NULL,
  note                text,
  created_at          timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX ix_business_review_event ON business_review_event (business_account_id, created_at);
CREATE INDEX ix_business_review_actor ON business_review_event (actor_id);

-- Le statut « approuvé » et le groupe tarifaire viennent d'une demande exécutée
-- par deux personnes, dans la même transaction, pour ce dossier et ce groupe.
CREATE OR REPLACE FUNCTION guard_business_account() RETURNS trigger AS $$
BEGIN
  IF pg_has_role(
    current_user, (SELECT relowner FROM pg_catalog.pg_class WHERE oid = TG_RELID), 'MEMBER'
  ) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' OR NEW.price_group IS NOT NULL OR NEW.approval_id IS NOT NULL THEN
      RAISE EXCEPTION 'business_account : un dossier commence en attente';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status = 'approved' AND (
    OLD.status <> 'approved'
    OR ROW(NEW.legal_name, NEW.country, NEW.tax_id, NEW.price_group, NEW.approval_id)
       IS DISTINCT FROM
       ROW(OLD.legal_name, OLD.country, OLD.tax_id, OLD.price_group, OLD.approval_id)
  ) OR NEW.price_group IS DISTINCT FROM OLD.price_group THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.admin_action_approval a
       WHERE a.id = NEW.approval_id AND a.kind = 'business_verification'
         AND a.approval_status = 'executed' AND a.executed_at >= now()
         AND a.payload ->> 'businessAccountId' = NEW.id::text
         AND a.payload ->> 'priceGroup' IS NOT DISTINCT FROM NEW.price_group
         AND a.requested_by <> NEW.user_id AND a.approved_by <> NEW.user_id
    ) THEN
      RAISE EXCEPTION 'business_account : approbation a deux personnes absente';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp;

CREATE TRIGGER trg_business_account_guard
  BEFORE INSERT OR UPDATE ON business_account
  FOR EACH ROW EXECUTE FUNCTION public.guard_business_account();

GRANT SELECT, INSERT, UPDATE ON business_account TO fanours_app;
GRANT SELECT, INSERT, DELETE ON business_document TO fanours_app;
GRANT SELECT, INSERT ON business_review_event TO fanours_app;
