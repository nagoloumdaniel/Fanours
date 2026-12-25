-- Taux de change indicatifs, saisis comme des données. Ils n'entrent dans aucun montant débité.
-- Ajout seul : corriger un taux, c'est en publier un plus récent.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

CREATE TABLE fx_rate (
  base       char(3) NOT NULL REFERENCES currency (code) ON DELETE RESTRICT,
  quote      char(3) NOT NULL REFERENCES currency (code) ON DELETE RESTRICT,
  -- Unités de `quote` pour une unité de `base`.
  rate       numeric(20, 10) NOT NULL,
  as_of      timestamptz NOT NULL,
  source     text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (base, quote, as_of),
  CONSTRAINT ck_fx_rate_value CHECK (rate > 0),
  CONSTRAINT ck_fx_rate_pair CHECK (base <> quote),
  CONSTRAINT ck_fx_rate_source CHECK (length(btrim(source)) > 0)
);
CREATE INDEX ix_fx_rate_quote ON fx_rate (quote);

GRANT SELECT, INSERT ON fx_rate TO fanours_app;
