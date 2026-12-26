-- Un retour n'est soldé que par son propre remboursement : un remboursement quelconque
-- de la commande, même d'un centime, ne suffit plus.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

ALTER TABLE return_request ADD COLUMN refund_id uuid REFERENCES refund (id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX uq_return_request_refund ON return_request (refund_id);
GRANT UPDATE (refund_id) ON return_request TO fanours_app;
