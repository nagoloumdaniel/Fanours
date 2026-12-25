-- 0007_mfa_enrollment_token.sql
-- Jeton d'enrolement MFA, remis hors bande aux comptes qui ont un role.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

ALTER TABLE auth_token DROP CONSTRAINT IF EXISTS ck_auth_token_purpose;
ALTER TABLE auth_token ADD CONSTRAINT ck_auth_token_purpose CHECK (
  purpose IN ('email_verification', 'password_reset', 'mfa_enrollment')
);
