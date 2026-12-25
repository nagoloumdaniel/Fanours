-- 0006_auth_token.sql
-- Jetons de verification d'adresse et de reinitialisation. Table distincte de
-- session : un jeton envoye par e-mail ne peut jamais ouvrir de session.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

CREATE TABLE IF NOT EXISTS auth_token (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
  purpose     text NOT NULL,
  token_hash  text NOT NULL,
  code_hash   text,
  attempts    integer NOT NULL DEFAULT 0,
  expires_at  timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_auth_token_hash UNIQUE (token_hash),
  CONSTRAINT ck_auth_token_purpose CHECK (
    purpose IN ('email_verification', 'password_reset')
  ),
  CONSTRAINT ck_auth_token_hash CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT ck_auth_token_code CHECK (
    code_hash IS NULL OR (purpose = 'email_verification' AND code_hash ~ '^[0-9a-f]{64}$')
  ),
  CONSTRAINT ck_auth_token_attempts CHECK (attempts BETWEEN 0 AND 5),
  CONSTRAINT ck_auth_token_expiry CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS ix_auth_token_user ON auth_token (user_id);

GRANT SELECT, INSERT, UPDATE ON auth_token TO fanours_app;
