-- Devis à révisions (cahier §9.3) : la demande de devis existante gagne des offres
-- envoyées par une seconde personne, des échanges et des statuts.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

ALTER TABLE quote_request DROP CONSTRAINT ck_quote_request_status; -- migrate:contract
ALTER TABLE quote_request
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
  -- « Expiré » se lit à partir de la validité de la dernière offre : rien à balayer.
  ADD CONSTRAINT ck_quote_request_status CHECK (status IN
    ('submitted', 'sent', 'negotiating', 'rejected', 'converted', 'closed'));

CREATE TABLE quote_revision (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id    uuid NOT NULL REFERENCES quote_request (id) ON DELETE RESTRICT,
  revision_no integer NOT NULL,
  content     jsonb NOT NULL,
  reason      text NOT NULL,
  valid_until timestamptz NOT NULL,
  created_by  uuid NOT NULL REFERENCES "user" (id) ON DELETE RESTRICT,
  created_at  timestamptz NOT NULL DEFAULT now(),
  sent_by     uuid REFERENCES "user" (id) ON DELETE RESTRICT,
  sent_at     timestamptz,
  CONSTRAINT uq_quote_revision_no UNIQUE (quote_id, revision_no),
  CONSTRAINT ck_quote_revision_no CHECK (revision_no > 0),
  CONSTRAINT ck_quote_revision_validity CHECK (valid_until > created_at),
  CONSTRAINT ck_quote_revision_sent CHECK ((sent_at IS NULL) = (sent_by IS NULL)),
  -- Quatre yeux : la personne qui rédige une offre ne l'envoie pas.
  CONSTRAINT ck_quote_revision_four_eyes CHECK (sent_by <> created_by)
);

-- Une offre naît brouillon ; son contenu ne se réécrit pas, l'envoi ne s'écrit qu'une fois.
CREATE OR REPLACE FUNCTION guard_quote_revision() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.sent_at IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.sent_at IS NULL
     AND (to_jsonb(NEW) - 'sent_by' - 'sent_at') = (to_jsonb(OLD) - 'sent_by' - 'sent_at') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'quote_revision: offre figée';
END $$ LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp;
CREATE TRIGGER trg_quote_revision_guard BEFORE INSERT OR UPDATE OR DELETE ON quote_revision
  FOR EACH ROW EXECUTE FUNCTION public.guard_quote_revision();

CREATE TABLE quote_message (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id   uuid NOT NULL REFERENCES quote_request (id) ON DELETE RESTRICT,
  author_id  uuid NOT NULL REFERENCES "user" (id) ON DELETE RESTRICT,
  internal   boolean NOT NULL DEFAULT false,
  body       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_quote_message_body CHECK (length(body) BETWEEN 1 AND 2000)
);
CREATE INDEX ix_quote_message_quote ON quote_message (quote_id, created_at);

GRANT UPDATE (status, updated_at) ON quote_request TO fanours_app;
REVOKE UPDATE, DELETE ON quote_revision, quote_message FROM fanours_app;
GRANT SELECT, INSERT ON quote_revision, quote_message TO fanours_app;
GRANT UPDATE (sent_by, sent_at) ON quote_revision TO fanours_app;
