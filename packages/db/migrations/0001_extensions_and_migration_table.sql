-- 0001_extensions_and_migration_table.sql
-- Extensions : pgcrypto, unaccent (recherche), btree_gist (paliers de prix, phase 2).
SET lock_timeout = '3s';
SET statement_timeout = '30s';

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- Le runner crée aussi cette table : il doit la lire avant toute migration.
CREATE TABLE IF NOT EXISTS schema_migrations (
  version     text PRIMARY KEY,
  checksum    text NOT NULL,
  applied_at  timestamptz NOT NULL DEFAULT now(),
  duration_ms integer NOT NULL DEFAULT 0
);

COMMENT ON TABLE schema_migrations IS
  'Migrations append-only : aucune ligne n''est jamais supprimee ni modifiee.';
