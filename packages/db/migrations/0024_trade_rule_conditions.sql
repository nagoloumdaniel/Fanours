-- Conditions d'application d'une règle (canal de vente, Incoterm) et avertissements.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

-- NULL : la règle vaut pour tous les canaux ou tous les Incoterms.
ALTER TABLE trade_rule
  ADD COLUMN sales_mode text,
  ADD COLUMN incoterm   text,
  ADD CONSTRAINT ck_trade_rule_sales_mode CHECK (sales_mode IN ('wholesale', 'retail')),
  ADD CONSTRAINT ck_trade_rule_incoterm CHECK (
    incoterm IN ('EXW','FCA','FOB','CFR','CIF','CPT','CIP','DAP','DPU','DDP')
  );

ALTER TABLE trade_rule DROP CONSTRAINT ck_trade_rule_type; -- migrate:contract
ALTER TABLE trade_rule ADD CONSTRAINT ck_trade_rule_type CHECK (
  rule_type IN ('vat', 'duty', 'flat_fee', 'prohibition', 'license', 'documentation', 'warning')
);
