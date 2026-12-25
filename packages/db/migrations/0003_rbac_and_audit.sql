-- 0003_rbac_and_audit.sql
-- RBAC : 9 roles, matrice de permissions, audit append-only avec chaine de hachage.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

CREATE TABLE IF NOT EXISTS role (
  code        text PRIMARY KEY,
  label       text NOT NULL,
  description text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_role_code CHECK (code IN (
    'super_admin', 'catalog_manager', 'order_manager', 'logistics_operator',
    'finance_manager', 'support_agent', 'compliance_manager',
    'marketing_manager', 'analyst_readonly'
  ))
);

CREATE TABLE IF NOT EXISTS permission (
  code        text PRIMARY KEY,
  role_code   text NOT NULL REFERENCES role (code) ON DELETE CASCADE,
  resource    text NOT NULL,
  action      text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_permission_resource CHECK (resource IN (
    'order', 'product', 'price_tier', 'export', 'export_financial', 'refund',
    'admin_role', 'audit_log', 'customs_rule', 'country',
    'business_document', 'business_account', 'customs_document'
  )),
  CONSTRAINT ck_permission_action CHECK (action IN (
    'read', 'create', 'update', 'delete', 'export', 'approve', 'refund',
    'manage_roles'
  )),
  -- Format role:resource:action, cohérent avec les trois colonnes.
  CONSTRAINT ck_permission_code CHECK (
    code = role_code || ':' || resource || ':' || action
  )
);

CREATE INDEX IF NOT EXISTS ix_permission_resource ON permission (resource);
CREATE INDEX IF NOT EXISTS ix_permission_role ON permission (role_code);

CREATE TABLE IF NOT EXISTS user_role (
  user_id     uuid NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
  role_code   text NOT NULL REFERENCES role (code) ON DELETE RESTRICT,
  granted_by  uuid REFERENCES "user" (id) ON DELETE SET NULL,
  granted_at  timestamptz NOT NULL DEFAULT now(),
  -- Attribution sans auteur : amorçage du premier compte, réservé au propriétaire.
  is_bootstrap boolean NOT NULL DEFAULT false,
  PRIMARY KEY (user_id, role_code),
  CONSTRAINT ck_user_role_no_self_grant CHECK (granted_by <> user_id),
  CONSTRAINT ck_user_role_bootstrap CHECK (NOT is_bootstrap OR granted_by IS NULL)
);

-- INSERT seulement : ON DELETE SET NULL doit pouvoir vider granted_by ensuite.
CREATE OR REPLACE FUNCTION guard_role_grant() RETURNS trigger AS $$
BEGIN
  IF NEW.is_bootstrap THEN
    IF NOT pg_has_role(
      current_user,
      (SELECT relowner FROM pg_catalog.pg_class WHERE oid = TG_RELID),
      'MEMBER'
    ) THEN
      RAISE EXCEPTION 'user_role : bootstrap reserve au proprietaire du schema';
    END IF;
  ELSIF NEW.granted_by IS NULL THEN
    RAISE EXCEPTION 'user_role : granted_by obligatoire hors bootstrap';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp;

DROP TRIGGER IF EXISTS trg_role_grant_guard ON user_role;
CREATE TRIGGER trg_role_grant_guard
  BEFORE INSERT ON user_role
  FOR EACH ROW EXECUTE FUNCTION public.guard_role_grant();

CREATE INDEX IF NOT EXISTS ix_user_role_role ON user_role (role_code);
CREATE INDEX IF NOT EXISTS ix_user_role_granted_by ON user_role (granted_by);

CREATE TABLE IF NOT EXISTS admin_action_approval (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind            text NOT NULL,
  payload         jsonb NOT NULL,
  payload_hash    text NOT NULL,
  amount          numeric(18, 4),
  currency        char(3),
  requested_by    uuid NOT NULL REFERENCES "user" (id) ON DELETE RESTRICT,
  approved_by     uuid REFERENCES "user" (id) ON DELETE RESTRICT,
  approval_status text NOT NULL DEFAULT 'pending',
  correlation_id  text NOT NULL,
  expires_at      timestamptz NOT NULL,
  executed_at     timestamptz,
  execution_ref   text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_approval_kind CHECK (kind IN (
    'refund', 'financial_export', 'price_tier_change', 'role_change',
    'country_suspension'
  )),
  CONSTRAINT ck_approval_status CHECK (approval_status IN (
    'pending', 'approved', 'rejected', 'expired', 'executed', 'cancelled'
  )),
  CONSTRAINT no_self_approval CHECK (
    approved_by IS NULL OR approved_by <> requested_by
  ),
  -- Sans ce CHECK, une action passe à 'executed' sans second approbateur.
  CONSTRAINT approver_required CHECK (
    approval_status NOT IN ('approved', 'executed') OR approved_by IS NOT NULL
  ),
  CONSTRAINT ck_approval_amount CHECK (amount >= 0),
  CONSTRAINT ck_approval_money CHECK ((amount IS NULL) = (currency IS NULL)),
  CONSTRAINT ck_approval_currency CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT executed_fields CHECK (
    approval_status <> 'executed'
    OR (executed_at IS NOT NULL AND execution_ref IS NOT NULL)
  ),
  CONSTRAINT uq_approval_execution_ref UNIQUE (execution_ref),
  CONSTRAINT ck_approval_expiry CHECK (expires_at > created_at),
  CONSTRAINT ck_approval_payload_hash CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT ck_approval_refund_amount CHECK (
    kind <> 'refund' OR (amount IS NOT NULL AND amount > 0)
  )
);

-- Une demande naît en attente, avance dans un seul sens et ne s'efface pas.
-- clock_timestamp() : une transaction laissée ouverte ne contourne pas l'expiration.
CREATE OR REPLACE FUNCTION guard_approval() RETURNS trigger AS $$
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'admin_action_approval : % interdit', TG_OP;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.approval_status <> 'pending' OR NEW.approved_by IS NOT NULL
       OR NEW.executed_at IS NOT NULL OR NEW.execution_ref IS NOT NULL THEN
      RAISE EXCEPTION 'admin_action_approval : insertion en pending seulement';
    END IF;
    NEW.created_at := now();
    RETURN NEW;
  END IF;

  IF ROW(NEW.id, NEW.kind, NEW.payload, NEW.payload_hash, NEW.amount, NEW.currency,
         NEW.requested_by, NEW.correlation_id, NEW.expires_at, NEW.created_at)
     IS DISTINCT FROM
     ROW(OLD.id, OLD.kind, OLD.payload, OLD.payload_hash, OLD.amount, OLD.currency,
         OLD.requested_by, OLD.correlation_id, OLD.expires_at, OLD.created_at) THEN
    RAISE EXCEPTION 'admin_action_approval : champ immuable';
  END IF;

  IF NEW.approval_status <> OLD.approval_status THEN
    IF NOT (
      (OLD.approval_status = 'pending'
        AND NEW.approval_status IN ('approved', 'rejected', 'expired', 'cancelled'))
      OR (OLD.approval_status = 'approved'
        AND NEW.approval_status IN ('executed', 'expired', 'cancelled'))
    ) THEN
      RAISE EXCEPTION 'admin_action_approval : transition % vers % interdite',
        OLD.approval_status, NEW.approval_status;
    END IF;
    IF NEW.approval_status IN ('approved', 'executed')
       AND OLD.expires_at <= clock_timestamp() THEN
      RAISE EXCEPTION 'admin_action_approval : demande expiree';
    END IF;
  END IF;

  IF NEW.approved_by IS DISTINCT FROM OLD.approved_by AND NOT (
    OLD.approved_by IS NULL
    AND OLD.approval_status = 'pending' AND NEW.approval_status = 'approved'
  ) THEN
    RAISE EXCEPTION 'admin_action_approval : approved_by s ecrit une fois, a l approbation';
  END IF;

  IF OLD.approval_status = 'approved' AND NEW.approval_status = 'executed' THEN
    NEW.executed_at := clock_timestamp();
  ELSIF ROW(NEW.executed_at, NEW.execution_ref)
        IS DISTINCT FROM ROW(OLD.executed_at, OLD.execution_ref) THEN
    RAISE EXCEPTION 'admin_action_approval : champ immuable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp;

DROP TRIGGER IF EXISTS trg_approval_guard ON admin_action_approval;
CREATE TRIGGER trg_approval_guard
  BEFORE INSERT OR UPDATE OR DELETE ON admin_action_approval
  FOR EACH ROW EXECUTE FUNCTION public.guard_approval();

DROP TRIGGER IF EXISTS trg_approval_no_truncate ON admin_action_approval;
CREATE TRIGGER trg_approval_no_truncate
  BEFORE TRUNCATE ON admin_action_approval
  FOR EACH STATEMENT EXECUTE FUNCTION public.guard_approval();

CREATE UNIQUE INDEX IF NOT EXISTS uq_approval_pending
  ON admin_action_approval (kind, requested_by, payload_hash)
  WHERE approval_status = 'pending';
CREATE INDEX IF NOT EXISTS ix_approval_requested_by
  ON admin_action_approval (requested_by);
CREATE INDEX IF NOT EXISTS ix_approval_approved_by
  ON admin_action_approval (approved_by);
CREATE INDEX IF NOT EXISTS ix_approval_kind_status
  ON admin_action_approval (kind, approval_status);

-- Journal d'audit append-only : une seule ecriture, jamais de mise a jour.
CREATE TABLE IF NOT EXISTS audit_log (
  id             bigserial PRIMARY KEY,
  occurred_at    timestamptz NOT NULL DEFAULT now(),
  actor_id       uuid,
  actor_role     text,
  action         text NOT NULL,
  object_type    text NOT NULL,
  object_id      text NOT NULL,
  result         text NOT NULL,
  correlation_id text NOT NULL,
  ip_hash        text,
  metadata       jsonb NOT NULL DEFAULT '{}'::jsonb,
  prev_hash      text,
  entry_hash     text NOT NULL UNIQUE,
  -- Un seul successeur par maillon : une fourche échoue au lieu de passer.
  CONSTRAINT uq_audit_log_prev_hash UNIQUE NULLS NOT DISTINCT (prev_hash),
  CONSTRAINT ck_audit_result CHECK (
    result IN ('success', 'failure', 'denied', 'ignored')
  )
);

CREATE INDEX IF NOT EXISTS ix_audit_log_occurred_at ON audit_log (occurred_at DESC);
CREATE INDEX IF NOT EXISTS ix_audit_log_actor ON audit_log (actor_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS ix_audit_log_object ON audit_log (object_type, object_id);
CREATE INDEX IF NOT EXISTS ix_audit_log_correlation ON audit_log (correlation_id);

-- Chaîne de hachage : chaque entrée porte le hash de la précédente.
-- Le hash couvre toute la ligne. Les colonnes NULL sont ignorées : une colonne
-- nullable ajoutée plus tard ne casse pas la vérification des anciennes lignes.
-- search_path fixe, pg_temp en dernier : sinon une table temporaire audit_log
-- masque la vraie et empoisonne la chaîne.
CREATE OR REPLACE FUNCTION audit_entry_hash(entry public.audit_log) RETURNS text AS $$
  SELECT encode(sha256(convert_to(jsonb_object_agg(key, value)::text, 'UTF8')), 'hex')
    FROM jsonb_each(to_jsonb(entry) - 'entry_hash')
   WHERE value <> 'null'::jsonb
$$ LANGUAGE sql STABLE SET timezone = 'UTC' SET search_path = pg_catalog, public, pg_temp;

CREATE OR REPLACE FUNCTION audit_chain() RETURNS trigger AS $$
BEGIN
  -- Sérialise les écritures jusqu'au COMMIT, table vide comprise.
  PERFORM pg_advisory_xact_lock(hashtext('audit_log'));
  -- Identifiant attribué sous verrou : l'ordre des id suit l'ordre de la chaîne.
  NEW.id := nextval(pg_get_serial_sequence('public.audit_log', 'id'));
  -- La date vient de la base : un client ne peut pas antidater une entrée.
  NEW.occurred_at := clock_timestamp();
  SELECT entry_hash INTO NEW.prev_hash FROM public.audit_log ORDER BY id DESC LIMIT 1;
  NEW.entry_hash := public.audit_entry_hash(NEW);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp;

CREATE OR REPLACE FUNCTION prevent_audit_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only (attempted %)', TG_OP;
END;
$$ LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp;

DROP TRIGGER IF EXISTS trg_audit_chain ON audit_log;
CREATE TRIGGER trg_audit_chain
  BEFORE INSERT ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_chain();

DROP TRIGGER IF EXISTS trg_audit_immutable ON audit_log;
CREATE TRIGGER trg_audit_immutable
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION prevent_audit_mutation();

DROP TRIGGER IF EXISTS trg_audit_no_truncate ON audit_log;
CREATE TRIGGER trg_audit_no_truncate
  BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_mutation();

REVOKE UPDATE, DELETE, TRUNCATE ON audit_log FROM PUBLIC;
