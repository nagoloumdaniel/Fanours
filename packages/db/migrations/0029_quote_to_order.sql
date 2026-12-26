-- Devis accepté → commande : une seule commande par devis, liée à l'offre acceptée.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

ALTER TABLE orders
  ADD COLUMN quote_id uuid REFERENCES quote_request (id) ON DELETE RESTRICT,
  ADD COLUMN quote_revision_id uuid REFERENCES quote_revision (id) ON DELETE RESTRICT,
  ADD COLUMN payment_terms text,
  ADD CONSTRAINT uq_orders_quote UNIQUE (quote_id),
  ADD CONSTRAINT ck_orders_quote CHECK ((quote_id IS NULL) = (quote_revision_id IS NULL));
