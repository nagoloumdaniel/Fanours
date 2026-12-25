-- 0002_identity.sql
-- Identite : comptes, identifiants externes, sessions, MFA, codes de recovery.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

CREATE TABLE IF NOT EXISTS "user" (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email          text NOT NULL,
  email_normalized text NOT NULL,
  email_verified_at timestamptz,
  password_hash  text,
  display_name   text,
  locale         text NOT NULL DEFAULT 'fr-FR',
  theme          text NOT NULL DEFAULT 'auto',
  status         text NOT NULL DEFAULT 'active',
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz,
  CONSTRAINT ck_user_locale CHECK (locale IN ('fr-FR', 'en', 'zh-CN')),
  CONSTRAINT ck_user_theme CHECK (theme IN ('light', 'dark', 'auto')),
  CONSTRAINT ck_user_status CHECK (status IN ('active', 'suspended', 'deleted')),
  CONSTRAINT ck_user_email_normalized CHECK (
    email_normalized <> '' AND email_normalized = lower(btrim(email))
  ),
  CONSTRAINT ck_user_deleted CHECK ((status = 'deleted') = (deleted_at IS NOT NULL)),
  CONSTRAINT ck_user_email_length CHECK (char_length(email) <= 254)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_user_email_normalized
  ON "user" (email_normalized) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_user_status ON "user" (status) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS auth_identity (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
  provider       text NOT NULL,
  provider_subject text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_auth_identity_provider_subject UNIQUE (provider, provider_subject),
  CONSTRAINT ck_auth_identity_provider CHECK (provider IN ('password', 'google'))
);

CREATE INDEX IF NOT EXISTS ix_auth_identity_user ON auth_identity (user_id);

CREATE TABLE IF NOT EXISTS session (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
  token_hash      text NOT NULL,
  profile         text NOT NULL DEFAULT 'client',
  ip_hash         text,
  user_agent      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  last_seen_at    timestamptz NOT NULL DEFAULT now(),
  absolute_expires_at timestamptz NOT NULL,
  revoked_at      timestamptz,
  revoked_reason  text,
  elevated_at     timestamptz,
  mfa_verified_at timestamptz,
  CONSTRAINT uq_session_token_hash UNIQUE (token_hash),
  CONSTRAINT ck_session_profile CHECK (
    profile IN ('client', 'admin', 'b2b_pending', 'sensitive_elevation')
  ),
  -- Seul un SHA-256 hexadécimal est accepté : jamais le jeton brut.
  CONSTRAINT ck_session_token_hash CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT ck_session_expiry CHECK (absolute_expires_at > created_at),
  CONSTRAINT ck_session_revocation CHECK (revoked_reason IS NULL OR revoked_at IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS ix_session_user_active
  ON session (user_id, last_seen_at DESC) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_session_user ON session (user_id);
CREATE INDEX IF NOT EXISTS ix_session_expiry ON session (absolute_expires_at);

CREATE TABLE IF NOT EXISTS mfa_method (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
  kind            text NOT NULL DEFAULT 'totp',
  algorithm       text NOT NULL DEFAULT 'SHA1',
  digits          integer NOT NULL DEFAULT 6,
  period_seconds  integer NOT NULL DEFAULT 30,
  secret_ciphertext text NOT NULL,
  secret_key_version text NOT NULL,
  last_counter    bigint NOT NULL DEFAULT 0,
  confirmed_at    timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  revoked_at      timestamptz,
  CONSTRAINT ck_mfa_method_kind CHECK (kind IN ('totp', 'webauthn')),
  CONSTRAINT ck_mfa_method_algorithm CHECK (algorithm = 'SHA1'),
  CONSTRAINT ck_mfa_method_digits CHECK (digits = 6),
  CONSTRAINT ck_mfa_method_period CHECK (period_seconds = 30),
  CONSTRAINT ck_mfa_method_counter CHECK (last_counter >= 0)
);

CREATE INDEX IF NOT EXISTS ix_mfa_method_user ON mfa_method (user_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_mfa_method_user_totp
  ON mfa_method (user_id) WHERE kind = 'totp' AND revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS recovery_code (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
  code_hash   text NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_recovery_code_user_hash UNIQUE (user_id, code_hash),
  CONSTRAINT ck_recovery_code_used_at CHECK (used_at IS NULL OR used_at >= created_at)
);

CREATE INDEX IF NOT EXISTS ix_recovery_code_user ON recovery_code (user_id);
CREATE INDEX IF NOT EXISTS ix_recovery_code_user_unused
  ON recovery_code (user_id) WHERE used_at IS NULL;
