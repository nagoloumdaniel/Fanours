-- Une demande de suppression désigne le compte, pas seulement une adresse qui peut changer.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

ALTER TABLE dispute ADD COLUMN account_id uuid REFERENCES "user" (id) ON DELETE SET NULL;
-- Demandes déjà ouvertes : rattachées à l'adresse qui les a créées.
UPDATE dispute d SET account_id = u.id FROM "user" u
 WHERE d.source = 'account_deletion' AND u.email_normalized = d.contact_email;
CREATE INDEX ix_dispute_account ON dispute (account_id) WHERE account_id IS NOT NULL;
