-- Le droit de mise à jour portait sur toute la ligne : le titulaire (user_id) d'un
-- dossier approuvé pouvait être remplacé.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

REVOKE UPDATE ON business_account FROM fanours_app;
GRANT UPDATE (legal_name, trade_name, country, address, tax_id, phone, contact_role, status,
  price_group, review_note, info_requested, approval_id, updated_at)
  ON business_account TO fanours_app;
