-- Courtage du transporteur : composante distincte, jamais dans une base taxable.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

ALTER TABLE trade_rule DROP CONSTRAINT ck_trade_rule_type; -- migrate:contract
ALTER TABLE trade_rule ADD CONSTRAINT ck_trade_rule_type CHECK (
  rule_type IN ('vat', 'duty', 'flat_fee', 'brokerage', 'prohibition', 'license',
                'documentation', 'warning')
);
