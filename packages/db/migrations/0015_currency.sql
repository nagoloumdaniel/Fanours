-- 0015_currency.sql
-- Les devises acceptées sont des données : en ajouter ou en ouvrir une ne demande aucun code.
-- Les décimales ne sont pas recopiées ici : elles viennent d'ISO 4217 (Intl), comme l'affichage.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

CREATE TABLE currency (
  code       char(3) PRIMARY KEY,
  is_enabled boolean NOT NULL DEFAULT false,
  CONSTRAINT ck_currency_code CHECK (code ~ '^[A-Z]{3}$')
);

-- Ouvertes : euro (référence), francs CFA, dollar, yen, yuan. GBP reste fermée.
INSERT INTO currency (code, is_enabled) VALUES
  ('EUR', true), ('XAF', true), ('XOF', true), ('USD', true), ('JPY', true), ('CNY', true),
  ('GBP', false);

ALTER TABLE price_tier ADD CONSTRAINT fk_price_tier_currency
  FOREIGN KEY (currency) REFERENCES currency (code) ON DELETE RESTRICT;
ALTER TABLE customer_price_rule ADD CONSTRAINT fk_customer_price_rule_currency
  FOREIGN KEY (currency) REFERENCES currency (code) ON DELETE RESTRICT;
ALTER TABLE cart ADD CONSTRAINT fk_cart_currency
  FOREIGN KEY (currency) REFERENCES currency (code) ON DELETE RESTRICT;
ALTER TABLE orders ADD CONSTRAINT fk_orders_currency
  FOREIGN KEY (currency) REFERENCES currency (code) ON DELETE RESTRICT;
ALTER TABLE payment ADD CONSTRAINT fk_payment_currency
  FOREIGN KEY (currency) REFERENCES currency (code) ON DELETE RESTRICT;
ALTER TABLE refund ADD CONSTRAINT fk_refund_currency
  FOREIGN KEY (currency) REFERENCES currency (code) ON DELETE RESTRICT;
ALTER TABLE invoice ADD CONSTRAINT fk_invoice_currency
  FOREIGN KEY (currency) REFERENCES currency (code) ON DELETE RESTRICT;

GRANT SELECT ON currency TO fanours_app;
