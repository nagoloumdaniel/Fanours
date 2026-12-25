-- 0014_search.sql
-- Recherche : plein texte sans accents, et trigrammes pour les sous-chaînes (dont le chinois, non segmenté).
SET lock_timeout = '3s';
SET statement_timeout = '30s';

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- unaccent() n'est que STABLE : ce nom fixe le dictionnaire et permet l'indexation.
CREATE OR REPLACE FUNCTION fold_text(value text) RETURNS text AS $$
  SELECT lower(public.unaccent('public.unaccent'::regdictionary, value))
$$ LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT SET search_path = pg_catalog, public, pg_temp;

ALTER TABLE product_translation
  ADD COLUMN search_vector tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('simple', public.fold_text(name)), 'A') ||
    setweight(to_tsvector('simple', public.fold_text(short_desc)), 'B') ||
    setweight(to_tsvector('simple', public.fold_text(description)), 'C')
  ) STORED;

CREATE INDEX ix_product_translation_fts ON product_translation USING gin (search_vector);
CREATE INDEX ix_product_translation_trgm
  ON product_translation USING gin (public.fold_text(name || ' ' || short_desc) public.gin_trgm_ops);
