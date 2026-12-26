-- Expéditions et suivi (cahier §12). Le dossier d'export est figé à la remise au
-- transporteur : contrôles passés, valeurs payées, parties déclarées.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

-- shortcut: un envoi par commande ; lever l'unicité quand les expéditions partielles
-- seront demandées.
CREATE TABLE shipment (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id        uuid NOT NULL REFERENCES orders (id) ON DELETE RESTRICT,
  carrier         text NOT NULL,
  tracking_number text NOT NULL,
  status          text NOT NULL DEFAULT 'label_created',
  dossier         jsonb NOT NULL,
  estimated_from  date NOT NULL,
  estimated_to    date NOT NULL,
  created_by      uuid NOT NULL REFERENCES "user" (id) ON DELETE RESTRICT,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_shipment_order UNIQUE (order_id),
  CONSTRAINT uq_shipment_tracking UNIQUE (carrier, tracking_number),
  CONSTRAINT ck_shipment_status CHECK (status IN ('label_created', 'handed_over', 'in_transit',
    'customs_hold', 'action_required', 'out_for_delivery', 'delivered', 'exception', 'returned')),
  CONSTRAINT ck_shipment_dossier CHECK (jsonb_typeof(dossier -> 'lines') = 'array'
    AND jsonb_typeof(dossier -> 'packages') = 'array'),
  CONSTRAINT ck_shipment_estimate CHECK (estimated_to >= estimated_from)
);
CREATE INDEX ix_shipment_creator ON shipment (created_by);

-- Un message rejoué par le transporteur porte le même identifiant.
CREATE TABLE tracking_event (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id       uuid NOT NULL REFERENCES shipment (id) ON DELETE RESTRICT,
  provider_event_id text NOT NULL,
  status            text NOT NULL,
  occurred_at       timestamptz NOT NULL,
  location          text,
  received_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_tracking_event UNIQUE (shipment_id, provider_event_id),
  CONSTRAINT ck_tracking_event_status CHECK (status IN ('label_created', 'handed_over',
    'in_transit', 'customs_hold', 'action_required', 'out_for_delivery', 'delivered',
    'exception', 'returned'))
);

REVOKE UPDATE, DELETE ON shipment, tracking_event FROM fanours_app;
GRANT SELECT, INSERT ON shipment, tracking_event TO fanours_app;
GRANT UPDATE (status, updated_at) ON shipment TO fanours_app;
