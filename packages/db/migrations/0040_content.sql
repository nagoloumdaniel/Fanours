-- Contenu éditorial (cahier §16.10, §17) : pages par langue, redirections internes.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

ALTER TABLE permission DROP CONSTRAINT ck_permission_resource; -- migrate:contract
ALTER TABLE permission ADD CONSTRAINT ck_permission_resource CHECK (resource IN (
  'order', 'order_confidential', 'product', 'price_tier', 'export', 'export_financial',
  'refund', 'admin_role', 'audit_log', 'customs_rule', 'country',
  'business_document', 'business_account', 'customs_document', 'stock',
  'content_page', 'support_ticket'
));

CREATE TABLE content_page (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug         text NOT NULL,
  status       text NOT NULL DEFAULT 'draft',
  indexable    boolean NOT NULL DEFAULT true,
  created_by   uuid NOT NULL REFERENCES "user" (id) ON DELETE RESTRICT,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  CONSTRAINT uq_content_page_slug UNIQUE (slug),
  CONSTRAINT ck_content_page_slug CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(slug) <= 80),
  CONSTRAINT ck_content_page_status CHECK (status IN ('draft', 'published'))
);
CREATE INDEX ix_content_page_creator ON content_page (created_by);

CREATE TABLE content_page_translation (
  page_id          uuid NOT NULL REFERENCES content_page (id) ON DELETE CASCADE,
  locale           text NOT NULL,
  title            text NOT NULL,
  body             text NOT NULL,
  meta_title       text,
  meta_description text,
  PRIMARY KEY (page_id, locale),
  CONSTRAINT ck_content_translation_locale CHECK (locale IN ('fr-FR', 'en', 'zh-CN')),
  CONSTRAINT ck_content_translation_title CHECK (length(title) BETWEEN 1 AND 150),
  CONSTRAINT ck_content_translation_body CHECK (length(body) BETWEEN 1 AND 10000),
  CONSTRAINT ck_content_translation_meta_title CHECK (length(meta_title) <= 70),
  CONSTRAINT ck_content_translation_meta_description CHECK (length(meta_description) <= 180)
);

-- Chemins internes seulement : une redirection ne sort jamais du site.
CREATE TABLE redirect_rule (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  from_path  text NOT NULL,
  to_path    text NOT NULL,
  created_by uuid NOT NULL REFERENCES "user" (id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_redirect_from UNIQUE (from_path),
  CONSTRAINT ck_redirect_loop CHECK (from_path <> to_path),
  CONSTRAINT ck_redirect_from CHECK (from_path ~ '^/(fr|en|zh-cn)(/[A-Za-z0-9_-]+)+$'),
  CONSTRAINT ck_redirect_to CHECK (to_path ~ '^/(fr|en|zh-cn)(/[A-Za-z0-9_-]+)*$')
);
CREATE INDEX ix_redirect_to ON redirect_rule (to_path);
CREATE INDEX ix_redirect_creator ON redirect_rule (created_by);

REVOKE UPDATE, DELETE ON content_page, content_page_translation, redirect_rule FROM fanours_app;
GRANT SELECT, INSERT, UPDATE ON content_page, content_page_translation TO fanours_app;
GRANT SELECT, INSERT, DELETE ON redirect_rule TO fanours_app;
GRANT UPDATE (to_path) ON redirect_rule TO fanours_app;
