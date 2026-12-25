-- Référentiel des pays des marchés (Europe, Afrique, Asie, ONU M49) et conditions par pays.
-- La liste ne décrit aucune règle : un pays sans profil dans trade_country reste sur devis.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

CREATE TABLE country_registry (
  code   char(2) PRIMARY KEY,
  region text NOT NULL,
  CONSTRAINT ck_country_registry_code CHECK (code ~ '^[A-Z]{2}$'),
  CONSTRAINT ck_country_registry_region CHECK (region IN ('europe', 'africa', 'asia'))
);

INSERT INTO country_registry (code, region)
SELECT code, 'europe' FROM unnest(string_to_array(
  'AD AL AT AX BA BE BG BY CH CZ DE DK EE ES FI FO FR GB GG GI GR HR HU IE IM IS IT JE LI LT LU '
  'LV MC MD ME MK MT NL NO PL PT RO RS RU SE SI SJ SK SM UA VA', ' ')) AS code
UNION ALL
SELECT code, 'africa' FROM unnest(string_to_array(
  'AO BF BI BJ BW CD CF CG CI CM CV DJ DZ EG EH ER ET GA GH GM GN GQ GW KE KM LR LS LY MA MG ML '
  'MR MU MW MZ NA NE NG RE RW SC SD SH SL SN SO SS ST SZ TD TG TN TZ UG YT ZA ZM ZW', ' ')) AS code
UNION ALL
SELECT code, 'asia' FROM unnest(string_to_array(
  'AE AF AM AZ BD BH BN BT CN CY GE HK ID IL IN IQ IR JO JP KG KH KP KR KW KZ LA LB LK MM MN MO '
  'MV MY NP OM PH PK PS QA SA SG SY TH TJ TL TM TR TW UZ VN YE', ' ')) AS code;

ALTER TABLE trade_country
  -- Seul DAP par défaut : DDP ne s'annonce que si l'organisation contractuelle existe.
  ADD COLUMN incoterms             text[] NOT NULL DEFAULT '{DAP}',
  -- Vide : aucune limite propre au pays.
  ADD COLUMN currencies            text[] NOT NULL DEFAULT '{}',
  ADD COLUMN restricted_categories uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN required_documents    text[] NOT NULL DEFAULT '{}',
  ADD COLUMN tax_id_required       boolean NOT NULL DEFAULT false,
  ADD COLUMN status_reason         text,
  ADD CONSTRAINT ck_trade_country_incoterms CHECK (
    incoterms <@ ARRAY['EXW','FCA','FOB','CFR','CIF','CPT','CIP','DAP','DPU','DDP']::text[]
  );

GRANT SELECT ON country_registry TO fanours_app;
GRANT UPDATE (incoterms, currencies, restricted_categories, required_documents, tax_id_required,
  status_reason) ON trade_country TO fanours_app;
