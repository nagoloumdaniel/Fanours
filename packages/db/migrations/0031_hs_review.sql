-- Code SH : proposé avec sa source, confirmé par une autre personne (cahier §11.5).
-- Seul un code confirmé ici permet la remise au transporteur.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

CREATE TABLE hs_review (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id   uuid NOT NULL REFERENCES product (id) ON DELETE CASCADE,
  variant_id   uuid,
  hs_code      char(6) NOT NULL,
  source_url   text NOT NULL,
  status       text NOT NULL DEFAULT 'suggested',
  requested_by uuid NOT NULL REFERENCES "user" (id) ON DELETE RESTRICT,
  reviewed_by  uuid REFERENCES "user" (id) ON DELETE RESTRICT,
  reviewed_at  timestamptz,
  note         text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_hs_review_variant FOREIGN KEY (product_id, variant_id)
    REFERENCES product_variant (product_id, id) ON DELETE CASCADE,
  CONSTRAINT ck_hs_review_code CHECK (hs_code ~ '^[0-9]{6}$'),
  CONSTRAINT ck_hs_review_source CHECK (source_url ~ '^https?://'),
  CONSTRAINT ck_hs_review_status CHECK (status IN ('suggested', 'confirmed', 'rejected')),
  CONSTRAINT ck_hs_review_decided CHECK (
    (status = 'suggested') = (reviewed_by IS NULL)
    AND (reviewed_by IS NULL) = (reviewed_at IS NULL)
  ),
  CONSTRAINT ck_hs_review_no_self_review CHECK (reviewed_by <> requested_by)
);
CREATE UNIQUE INDEX uq_hs_review_pending ON hs_review (product_id, variant_id)
  NULLS NOT DISTINCT WHERE status = 'suggested';
CREATE INDEX ix_hs_review_product ON hs_review (product_id, variant_id, reviewed_at);
CREATE INDEX ix_hs_review_requester ON hs_review (requested_by);
CREATE INDEX ix_hs_review_reviewer ON hs_review (reviewed_by);

-- Une proposition naît « suggested » et ne se décide qu'une fois.
CREATE OR REPLACE FUNCTION guard_hs_review() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.status = 'suggested' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'suggested' THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'hs_review : revue figee';
END $$ LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp;
CREATE TRIGGER trg_hs_review_guard BEFORE INSERT OR UPDATE ON hs_review
  FOR EACH ROW EXECUTE FUNCTION public.guard_hs_review();

REVOKE UPDATE, DELETE ON hs_review FROM fanours_app;
GRANT SELECT, INSERT ON hs_review TO fanours_app;
GRANT UPDATE (status, reviewed_by, reviewed_at, note) ON hs_review TO fanours_app;
