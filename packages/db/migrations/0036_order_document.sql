-- Justificatifs d'une expédition (licence d'importation, certificats) : un fichier
-- chiffré, validé par une autre personne que celle qui l'a déposé.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

CREATE TABLE order_document (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id     uuid NOT NULL REFERENCES orders (id) ON DELETE RESTRICT,
  name         text NOT NULL,
  reference    text NOT NULL,
  file_name    text NOT NULL,
  content_type text NOT NULL,
  size_bytes   integer NOT NULL,
  sha256       char(64) NOT NULL,
  storage_key  text NOT NULL,
  scan_status  text NOT NULL,
  uploaded_by  uuid NOT NULL REFERENCES "user" (id) ON DELETE RESTRICT,
  uploaded_at  timestamptz NOT NULL DEFAULT now(),
  validated_by uuid REFERENCES "user" (id) ON DELETE RESTRICT,
  validated_at timestamptz,
  CONSTRAINT uq_order_document_content UNIQUE (order_id, name, sha256),
  CONSTRAINT ck_order_document_name CHECK (length(name) BETWEEN 1 AND 200),
  CONSTRAINT ck_order_document_reference CHECK (length(reference) BETWEEN 1 AND 200),
  CONSTRAINT ck_order_document_size CHECK (size_bytes > 0),
  CONSTRAINT ck_order_document_scan CHECK (scan_status IN ('clean', 'not_scanned')),
  CONSTRAINT ck_order_document_validated CHECK ((validated_by IS NULL) = (validated_at IS NULL)),
  CONSTRAINT ck_order_document_second CHECK (validated_by <> uploaded_by)
);
CREATE INDEX ix_order_document_uploader ON order_document (uploaded_by);
CREATE INDEX ix_order_document_validator ON order_document (validated_by);

REVOKE UPDATE, DELETE ON order_document FROM fanours_app;
GRANT SELECT, INSERT ON order_document TO fanours_app;
GRANT UPDATE (validated_by, validated_at) ON order_document TO fanours_app;
