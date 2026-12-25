-- 0008_catalog.sql
-- Catalogue, carrousel d'accueil et ressource de permission « stock ». Aucun DELETE de produit : on archive.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

-- La contrainte de 0003 est élargie : aucune valeur existante n'est retirée.
ALTER TABLE permission DROP CONSTRAINT ck_permission_resource; -- migrate:contract
ALTER TABLE permission ADD CONSTRAINT ck_permission_resource CHECK (resource IN (
  'order', 'product', 'price_tier', 'export', 'export_financial', 'refund',
  'admin_role', 'audit_log', 'customs_rule', 'country',
  'business_document', 'business_account', 'customs_document', 'stock'
));

CREATE TABLE category (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id  uuid REFERENCES category (id) ON DELETE RESTRICT,
  position   integer NOT NULL DEFAULT 0,
  image_key  text,
  is_active  boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_category_parent CHECK (parent_id <> id),
  CONSTRAINT ck_category_position CHECK (position >= 0)
);
CREATE INDEX ix_category_parent ON category (parent_id, position);

CREATE TABLE category_translation (
  category_id uuid NOT NULL REFERENCES category (id) ON DELETE CASCADE,
  locale      text NOT NULL,
  name        text NOT NULL,
  slug        text NOT NULL,
  description text NOT NULL DEFAULT '',
  PRIMARY KEY (category_id, locale),
  CONSTRAINT uq_category_slug UNIQUE (locale, slug),
  CONSTRAINT ck_category_locale CHECK (locale IN ('fr-FR', 'en', 'zh-CN')),
  CONSTRAINT ck_category_name CHECK (length(btrim(name)) > 0)
);

CREATE TABLE product (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sku                 text NOT NULL,
  status              text NOT NULL DEFAULT 'draft',
  sales_modes         text[] NOT NULL,
  moq                 integer NOT NULL,
  order_multiple      integer NOT NULL,
  category_id         uuid REFERENCES category (id) ON DELETE RESTRICT,
  is_featured         boolean NOT NULL DEFAULT false,
  position            integer NOT NULL DEFAULT 0,
  origin_country      char(2) NOT NULL,
  hs_code             text,
  net_weight_g        integer NOT NULL,
  gross_weight_g      integer NOT NULL,
  length_mm           integer NOT NULL,
  width_mm            integer NOT NULL,
  height_mm           integer NOT NULL,
  prep_delay_min_days integer NOT NULL DEFAULT 0,
  prep_delay_max_days integer NOT NULL DEFAULT 0,
  restock_lead_days   integer NOT NULL DEFAULT 0,
  required_documents  text[] NOT NULL DEFAULT '{}',
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_product_sku UNIQUE (sku),
  CONSTRAINT ck_product_status CHECK (status IN ('draft', 'in_review', 'published', 'suspended', 'archived')),
  CONSTRAINT ck_product_moq CHECK (moq > 0 AND order_multiple > 0),
  CONSTRAINT ck_product_sales_modes CHECK (
    cardinality(sales_modes) > 0 AND sales_modes <@ ARRAY['wholesale', 'retail']::text[]
  ),
  CONSTRAINT ck_product_country CHECK (origin_country ~ '^[A-Z]{2}$'),
  CONSTRAINT ck_product_weights CHECK (net_weight_g > 0 AND gross_weight_g >= net_weight_g),
  CONSTRAINT ck_product_dimensions CHECK (length_mm > 0 AND width_mm > 0 AND height_mm > 0),
  CONSTRAINT ck_product_delays CHECK (
    prep_delay_min_days >= 0 AND prep_delay_max_days >= prep_delay_min_days
    AND restock_lead_days >= 0 AND position >= 0
  )
);
CREATE INDEX ix_product_status ON product (status, created_at);
CREATE INDEX ix_product_category ON product (category_id);
CREATE INDEX ix_product_featured ON product (position) WHERE status = 'published' AND is_featured;

CREATE TABLE product_translation (
  product_id  uuid NOT NULL REFERENCES product (id) ON DELETE CASCADE,
  locale      text NOT NULL,
  name        text NOT NULL,
  short_desc  text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '',
  slug        text NOT NULL,
  seo_title   text,
  seo_desc    text,
  PRIMARY KEY (product_id, locale),
  CONSTRAINT uq_product_slug UNIQUE (locale, slug),
  CONSTRAINT ck_product_translation_locale CHECK (locale IN ('fr-FR', 'en', 'zh-CN')),
  CONSTRAINT ck_product_translation_name CHECK (length(btrim(name)) > 0)
);

CREATE TABLE product_variant (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id     uuid NOT NULL REFERENCES product (id) ON DELETE CASCADE,
  sku            text NOT NULL,
  attributes     jsonb NOT NULL DEFAULT '{}'::jsonb,
  barcode        text,
  weight_g       integer,
  moq            integer,
  order_multiple integer,
  is_active      boolean NOT NULL DEFAULT true,
  CONSTRAINT uq_product_variant_sku UNIQUE (sku),
  -- Cible des clés étrangères composites : une variante reste liée à son produit.
  CONSTRAINT uq_product_variant_pair UNIQUE (product_id, id),
  CONSTRAINT ck_product_variant_attributes CHECK (jsonb_typeof(attributes) = 'object'),
  CONSTRAINT ck_product_variant_rules CHECK (moq > 0 AND order_multiple > 0 AND weight_g > 0)
);

CREATE TABLE product_media (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id  uuid NOT NULL REFERENCES product (id) ON DELETE CASCADE,
  variant_id  uuid,
  storage_key text NOT NULL,
  media_type  text NOT NULL DEFAULT 'image',
  position    integer NOT NULL DEFAULT 0,
  alt         jsonb NOT NULL DEFAULT '{}'::jsonb,
  width       integer,
  height      integer,
  CONSTRAINT fk_product_media_variant FOREIGN KEY (product_id, variant_id)
    REFERENCES product_variant (product_id, id) ON DELETE CASCADE,
  CONSTRAINT uq_product_media_key UNIQUE (storage_key),
  CONSTRAINT ck_product_media_type CHECK (media_type IN ('image', 'video')),
  CONSTRAINT ck_product_media_position CHECK (position >= 0),
  CONSTRAINT ck_product_media_alt CHECK (jsonb_typeof(alt) = 'object')
);
CREATE INDEX ix_product_media_product ON product_media (product_id, position);

CREATE TABLE product_compliance (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id           uuid NOT NULL REFERENCES product (id) ON DELETE CASCADE,
  variant_id           uuid,
  hs_code_proposed     text,
  hs_code_validated    text,
  hs_version           text,
  hs_authority         text,
  origin_country       char(2) NOT NULL,
  restricted_countries text[] NOT NULL DEFAULT '{}',
  required_documents   text[] NOT NULL DEFAULT '{}',
  notes                text,
  reviewed_by          uuid REFERENCES "user" (id) ON DELETE SET NULL,
  reviewed_at          timestamptz,
  CONSTRAINT fk_product_compliance_variant FOREIGN KEY (product_id, variant_id)
    REFERENCES product_variant (product_id, id) ON DELETE CASCADE,
  CONSTRAINT uq_product_compliance UNIQUE NULLS NOT DISTINCT (product_id, variant_id),
  CONSTRAINT ck_product_compliance_origin CHECK (origin_country ~ '^[A-Z]{2}$')
);

CREATE TABLE home_slide (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  image_key  text NOT NULL,
  link_path  text NOT NULL,
  position   integer NOT NULL DEFAULT 0,
  is_active  boolean NOT NULL DEFAULT true,
  starts_at  timestamptz,
  ends_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- Chemin interne seulement : ni protocole, ni « // hôte », ni barre inverse.
  CONSTRAINT ck_home_slide_link CHECK (link_path ~ '^/([A-Za-z0-9_-][A-Za-z0-9_/?=&.%-]*)?$'),
  CONSTRAINT ck_home_slide_position CHECK (position >= 0),
  CONSTRAINT ck_home_slide_window CHECK (ends_at > starts_at)
);

CREATE TABLE home_slide_translation (
  slide_id  uuid NOT NULL REFERENCES home_slide (id) ON DELETE CASCADE,
  locale    text NOT NULL,
  title     text NOT NULL,
  cta_label text NOT NULL,
  PRIMARY KEY (slide_id, locale),
  CONSTRAINT ck_home_slide_locale CHECK (locale IN ('fr-FR', 'en', 'zh-CN'))
);

GRANT SELECT, INSERT, UPDATE, DELETE
  ON category, category_translation, product_media, home_slide, home_slide_translation TO fanours_app;
GRANT SELECT, INSERT, UPDATE
  ON product, product_translation, product_variant, product_compliance TO fanours_app;
