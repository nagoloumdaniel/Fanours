-- Paiement, remboursements, factures, file d'e-mails et notifications.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

-- Un seul essai de paiement ouvert par commande : pas de double paiement.
CREATE UNIQUE INDEX uq_payment_open ON payment (order_id) WHERE status IN ('pending', 'processing');

-- Montant, devise et commande d'un paiement ne se réécrivent pas.
REVOKE UPDATE ON payment FROM fanours_app;
GRANT UPDATE (status, paid_at, updated_at) ON payment TO fanours_app;

-- T05 rouvre le délai de paiement d'une commande.
GRANT UPDATE (placed_at) ON orders TO fanours_app;

-- Un remboursement vient d'une demande approuvée par une seconde personne.
ALTER TABLE refund ADD COLUMN approval_id uuid REFERENCES admin_action_approval (id) ON DELETE RESTRICT;
ALTER TABLE refund ADD CONSTRAINT uq_refund_approval UNIQUE (approval_id);
REVOKE UPDATE ON refund FROM fanours_app;
GRANT UPDATE (status, provider_refund_id, updated_at) ON refund TO fanours_app;

CREATE OR REPLACE FUNCTION guard_refund() RETURNS trigger AS $$
BEGIN
  IF pg_has_role(
    current_user, (SELECT relowner FROM pg_catalog.pg_class WHERE oid = TG_RELID), 'MEMBER'
  ) THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.admin_action_approval a
     WHERE a.id = NEW.approval_id AND a.kind = 'refund'
       AND a.approval_status = 'executed' AND a.executed_at >= now()
       AND a.requested_by = NEW.requested_by AND a.approved_by = NEW.approved_by
       AND (a.payload ->> 'paymentId')::uuid = NEW.payment_id
       AND (a.payload ->> 'amountMinor')::numeric
           = public.minor_units(NEW.amount, NEW.currency::text)
  ) THEN
    RAISE EXCEPTION 'refund : remboursement sans approbation conforme';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp;
CREATE TRIGGER trg_refund_guard BEFORE INSERT ON refund
  FOR EACH ROW EXECUTE FUNCTION public.guard_refund();

-- Un reçu par commande, un avoir par remboursement. Le contenu est figé à l'émission.
ALTER TABLE invoice DROP CONSTRAINT uq_invoice_order_type;
ALTER TABLE invoice ADD COLUMN refund_id uuid REFERENCES refund (id) ON DELETE RESTRICT;
ALTER TABLE invoice ADD COLUMN snapshot jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE invoice ADD CONSTRAINT uq_invoice_refund UNIQUE (refund_id);
CREATE UNIQUE INDEX uq_invoice_order_type ON invoice (order_id, type) WHERE type <> 'credit_note';
CREATE INDEX ix_invoice_order ON invoice (order_id);
REVOKE UPDATE ON invoice FROM fanours_app;
GRANT UPDATE (pdf_storage_key) ON invoice TO fanours_app;

-- Numéros sans trou : le compteur avance dans la transaction qui émet le document.
CREATE TABLE invoice_counter (
  type text NOT NULL,
  year integer NOT NULL,
  last integer NOT NULL,
  PRIMARY KEY (type, year),
  CONSTRAINT ck_invoice_counter_last CHECK (last > 0)
);
GRANT SELECT, INSERT, UPDATE ON invoice_counter TO fanours_app;

-- File d'envoi : essais, échéance et mise à l'écart (dead).
ALTER TABLE email_delivery
  ADD COLUMN user_id uuid REFERENCES "user" (id) ON DELETE CASCADE,
  ADD COLUMN payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN next_attempt_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN last_error text;
ALTER TABLE email_delivery DROP CONSTRAINT ck_email_delivery_status;
ALTER TABLE email_delivery ADD CONSTRAINT ck_email_delivery_status
  CHECK (status IN ('pending', 'sent', 'delivered', 'bounced', 'failed', 'dead'));
CREATE INDEX ix_email_delivery_due ON email_delivery (next_attempt_at) WHERE status IN ('pending', 'failed');

ALTER TABLE notification ADD COLUMN dedupe_key text;
ALTER TABLE notification ADD CONSTRAINT uq_notification_dedupe UNIQUE (dedupe_key);
