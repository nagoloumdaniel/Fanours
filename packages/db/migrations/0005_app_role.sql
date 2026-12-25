-- 0005_app_role.sql
-- Role applicatif non proprietaire. NOLOGIN et sans mot de passe : l'exploitant
-- cree hors depot un compte de connexion membre de ce role (DATABASE_URL).
-- Les migrations et le seed utilisent le proprietaire (DATABASE_MIGRATION_URL).
SET lock_timeout = '3s';
SET statement_timeout = '30s';

-- Les roles sont communs a toute l'instance : une autre base a pu le creer.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fanours_app') THEN
    CREATE ROLE fanours_app NOLOGIN;
  END IF;
EXCEPTION WHEN duplicate_object OR unique_violation THEN
  NULL;
END;
$$;

REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO fanours_app;

-- Liste blanche : une nouvelle table n'est pas accessible sans GRANT explicite.
GRANT SELECT ON role, permission TO fanours_app;
GRANT SELECT, INSERT ON audit_log, consumed_event TO fanours_app;
GRANT SELECT, INSERT, UPDATE
  ON "user", session, mfa_method, admin_action_approval, outbox_event TO fanours_app;
GRANT SELECT, INSERT, DELETE ON auth_identity, user_role TO fanours_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON recovery_code TO fanours_app;
GRANT USAGE ON SEQUENCE audit_log_id_seq TO fanours_app;
