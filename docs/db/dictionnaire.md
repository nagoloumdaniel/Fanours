# Dictionnaire de données (Phases 1 et 2)

Source de vérité : `packages/db/migrations/*.sql`. Miroir typé : `packages/db/src/schema.ts`.

## Conventions et limites

1. Les tables sont au singulier, les colonnes en `snake_case`.
2. Les identifiants sont des UUID v4 (`gen_random_uuid()`). Le cahier des charges préfère l'UUID v7. PostgreSQL 16 ne le génère pas.
3. La durée de conservation n'est pas décidée. Elle doit l'être avant la production, journal d'audit compris.
4. Les longueurs des textes libres sont bornées par l'application (Zod), pas par la base, sauf l'e-mail.
5. Les migrations créent les tables de la tâche 2. La tâche 9 ajoute `rbac_scope`.

## Rôles de base et connexions

| Variable | Compte | Usage |
|---|---|---|
| `DATABASE_MIGRATION_URL` | propriétaire du schéma, avec `CREATEROLE` | migrations et seed seulement |
| `DATABASE_URL` | compte membre de `fanours_app` | application et workers |

La migration 0005 crée `fanours_app` : `NOLOGIN`, sans mot de passe, non propriétaire. L'exploitant crée le compte de connexion hors du dépôt : `CREATE ROLE <nom> LOGIN IN ROLE fanours_app;`, puis `\password <nom>` dans `psql`.

| Table | Droits de `fanours_app` |
|---|---|
| `role`, `permission` | `SELECT` |
| `audit_log`, `consumed_event` | `SELECT`, `INSERT` |
| `user`, `session`, `mfa_method`, `admin_action_approval`, `outbox_event` | `SELECT`, `INSERT`, `UPDATE` |
| `auth_identity`, `user_role` | `SELECT`, `INSERT`, `DELETE` |
| `recovery_code` | `SELECT`, `INSERT`, `UPDATE`, `DELETE` |
| `schema_migrations` | aucun |

Une nouvelle table reste inaccessible à l'application sans `GRANT` explicite dans sa migration.

Toute fonction du schéma fixe `search_path = pg_catalog, public, pg_temp`. Un test le vérifie.

## Limites de sécurité connues

1. La chaîne d'audit n'a pas d'ancrage externe. Une personne avec le compte propriétaire peut supprimer les dernières lignes ou réécrire toute la chaîne. Le dernier `entry_hash` doit être copié régulièrement hors de la base. Ce n'est pas encore fait.
2. La base ne vérifie pas que `approved_by` détient le droit `approve`, ni que `payload_hash` correspond à `payload`. L'application doit le faire, avec `FOUR_EYES`.
3. La base ne vérifie pas que `granted_by` est la personne connectée. Un compte applicatif compromis peut déclarer un autre auteur et attribuer un rôle. Le changement de rôle n'exige pas en base une demande approuvée.
4. Le double contrôle sur `admin_role` demande deux `super_admin`. Le second s'attribue lors de l'amorçage.
5. `lower()` de PostgreSQL et la mise en minuscules de l'application peuvent différer sur des caractères rares. `btrim` ne retire que les espaces.

## `schema_migrations`

Suivi des migrations appliquées.

| Colonne | Type | Obligatoire | Unique | Défaut | Source | Sensibilité | Définition |
|---|---|---|---|---|---|---|---|
| `version` | text | oui | PK | aucun | runner | interne | Numéro à 4 chiffres |
| `checksum` | text | oui | non | aucun | runner | interne | SHA-256 du fichier, fins de ligne LF |
| `applied_at` | timestamptz | oui | non | `now()` | base | interne | Date d'application |
| `duration_ms` | integer | oui | non | `0` | runner | interne | Durée d'application en millisecondes |

Le runner refuse un fichier modifié, absent, en double ou mal nommé.

## `user`

Compte d'une personne.

| Colonne | Type | Obligatoire | Unique | Défaut | Source | Sensibilité | Définition |
|---|---|---|---|---|---|---|---|
| `id` | uuid | oui | PK | `gen_random_uuid()` | base | interne | Identifiant technique |
| `email` | text | oui | non | aucun | utilisateur | personnelle | E-mail saisi, 254 caractères maximum |
| `email_normalized` | text | oui | parmi les comptes non supprimés | aucun | application | personnelle | `lower(btrim(email))`, contrôlé par la base |
| `email_verified_at` | timestamptz | non | non | aucun | application | personnelle | Preuve de possession de l'e-mail |
| `password_hash` | text | non | non | aucun | application | secrète | Hash Argon2id, vide pour un compte externe |
| `display_name` | text | non | non | aucun | utilisateur | personnelle | Nom affiché |
| `locale` | text | oui | non | `fr-FR` | utilisateur | personnelle | `fr-FR`, `en` ou `zh-CN` |
| `theme` | text | oui | non | `auto` | utilisateur | interne | `light`, `dark` ou `auto` |
| `status` | text | oui | non | `active` | application | interne | `active`, `suspended` ou `deleted` |
| `created_at` | timestamptz | oui | non | `now()` | base | interne | Date de création |
| `updated_at` | timestamptz | oui | non | `now()` | base | interne | Dernière modification, tenue par l'application |
| `deleted_at` | timestamptz | non | non | aucun | application | interne | Suppression logique |

`email_normalized` vaut `lower(btrim(email))`. `status = deleted` et `deleted_at` vont toujours ensemble.

Un e-mail redevient libre après la suppression logique du compte. L'anonymisation (droit à l'effacement) reste à concevoir.

## `auth_identity`

Identité de connexion liée à un compte.

| Colonne | Type | Obligatoire | Unique | Défaut | Source | Sensibilité | Définition |
|---|---|---|---|---|---|---|---|
| `id` | uuid | oui | PK | `gen_random_uuid()` | base | interne | Identifiant technique |
| `user_id` | uuid | oui | non | aucun | application | personnelle | Compte propriétaire |
| `provider` | text | oui | avec `provider_subject` | aucun | application | interne | `password` ou `google` |
| `provider_subject` | text | oui | avec `provider` | aucun | fournisseur | personnelle | Identifiant chez le fournisseur |
| `created_at` | timestamptz | oui | non | `now()` | base | interne | Date de création |

`user_id` : `ON DELETE CASCADE`, l'identité n'a pas de sens sans le compte.

## `session`

Session ouverte.

| Colonne | Type | Obligatoire | Unique | Défaut | Source | Sensibilité | Définition |
|---|---|---|---|---|---|---|---|
| `id` | uuid | oui | PK | `gen_random_uuid()` | base | interne | Identifiant technique |
| `user_id` | uuid | oui | non | aucun | application | personnelle | Compte propriétaire |
| `token_hash` | text | oui | oui | aucun | application | secrète | SHA-256 hexadécimal du jeton. Le jeton brut n'est jamais stocké |
| `profile` | text | oui | non | `client` | application | interne | `client`, `admin`, `b2b_pending` ou `sensitive_elevation` |
| `ip_hash` | text | non | non | aucun | application | personnelle | Empreinte de l'adresse IP |
| `user_agent` | text | non | non | aucun | requête | personnelle | Navigateur déclaré |
| `created_at` | timestamptz | oui | non | `now()` | base | interne | Date de création |
| `last_seen_at` | timestamptz | oui | non | `now()` | base | interne | Dernière activité |
| `absolute_expires_at` | timestamptz | oui | non | aucun | application | interne | Expiration absolue, après `created_at` |
| `revoked_at` | timestamptz | non | non | aucun | application | interne | Date de révocation |
| `revoked_reason` | text | non | non | aucun | application | interne | Motif, seulement si `revoked_at` existe |
| `elevated_at` | timestamptz | non | non | aucun | application | interne | Élévation de privilège |
| `mfa_verified_at` | timestamptz | non | non | aucun | application | interne | Second facteur validé |

`user_id` : `ON DELETE CASCADE`.

## `mfa_method`

Second facteur.

| Colonne | Type | Obligatoire | Unique | Défaut | Source | Sensibilité | Définition |
|---|---|---|---|---|---|---|---|
| `id` | uuid | oui | PK | `gen_random_uuid()` | base | interne | Identifiant technique |
| `user_id` | uuid | oui | non | aucun | application | personnelle | Compte propriétaire |
| `kind` | text | oui | non | `totp` | application | interne | `totp` ou `webauthn` |
| `algorithm` | text | oui | non | `SHA1` | application | interne | `SHA1` seul (RFC 6238) |
| `digits` | integer | oui | non | `6` | application | interne | `6` seul |
| `period_seconds` | integer | oui | non | `30` | application | interne | `30` seul |
| `secret_ciphertext` | text | oui | non | aucun | application | secrète | Secret chiffré en enveloppe |
| `secret_key_version` | text | oui | non | aucun | application | interne | Version de la clé de chiffrement |
| `last_counter` | bigint | oui | non | `0` | application | interne | Dernier compteur accepté (anti-rejeu), positif ou nul |
| `confirmed_at` | timestamptz | non | non | aucun | application | interne | Activation confirmée |
| `created_at` | timestamptz | oui | non | `now()` | base | interne | Date de création |
| `revoked_at` | timestamptz | non | non | aucun | application | interne | Révocation |

Un seul TOTP non révoqué par compte. `user_id` : `ON DELETE CASCADE`.

## `recovery_code`

Code de secours à usage unique.

| Colonne | Type | Obligatoire | Unique | Défaut | Source | Sensibilité | Définition |
|---|---|---|---|---|---|---|---|
| `id` | uuid | oui | PK | `gen_random_uuid()` | base | interne | Identifiant technique |
| `user_id` | uuid | oui | non | aucun | application | personnelle | Compte propriétaire |
| `code_hash` | text | oui | avec `user_id` | aucun | application | secrète | Hash Argon2id du code |
| `used_at` | timestamptz | non | non | aucun | application | interne | Utilisation, après `created_at` |
| `created_at` | timestamptz | oui | non | `now()` | base | interne | Date de création |

`user_id` : `ON DELETE CASCADE`.

## `role`

Liste fermée des 9 rôles (donnée de référence).

| Colonne | Type | Obligatoire | Unique | Défaut | Source | Sensibilité | Définition |
|---|---|---|---|---|---|---|---|
| `code` | text | oui | PK | aucun | seed | interne | Code du rôle |
| `label` | text | oui | non | aucun | seed | interne | Libellé |
| `description` | text | oui | non | `''` | seed | interne | Description |
| `created_at` | timestamptz | oui | non | `now()` | base | interne | Date de création |



## `permission`

Autorisation accordée à un rôle. Une ligne par triplet.

| Colonne | Type | Obligatoire | Unique | Défaut | Source | Sensibilité | Définition |
|---|---|---|---|---|---|---|---|
| `code` | text | oui | PK | aucun | seed | interne | `role_code:resource:action` |
| `role_code` | text | oui | non | aucun | seed | interne | Rôle, clé étrangère vers `role` |
| `resource` | text | oui | non | aucun | seed | interne | 1 des ressources de `RESOURCES` (dont `analytics`, lecture des indicateurs, migration 0043) |
| `action` | text | oui | non | aucun | seed | interne | 1 des 8 actions |
| `created_at` | timestamptz | oui | non | `now()` | base | interne | Date de création |

La matrice vit dans `packages/domain/src/permissions.ts`. Le refus est la règle par défaut. `role_code` : `ON DELETE CASCADE`, une permission n'a pas de sens sans son rôle. Le seed supprime, dans sa transaction, toute permission absente de la matrice.

Les pièces B2B (`business_document`) sont réservées à `super_admin` et `compliance_manager`. `support_agent` lit les remboursements et ne les demande pas.

### Double contrôle

Le demandeur et l'approbateur sont deux personnes différentes.

| Demande | Demandeur | Approbateur |
|---|---|---|
| `price_tier` create, update | `super_admin`, `catalog_manager` | `super_admin`, `catalog_manager` |
| `price_tier` delete | `super_admin` | `super_admin`, `catalog_manager` |
| `export_financial` export | `super_admin`, `finance_manager` | `super_admin`, `finance_manager` |
| `refund` refund | `super_admin`, `finance_manager` | `super_admin`, `finance_manager` |
| `admin_role` update, manage_roles | `super_admin` | `super_admin` |
| `country` update | `super_admin` | `super_admin`, `compliance_manager` |

## `user_role`

Attribution d'un rôle à un compte (N:N).

| Colonne | Type | Obligatoire | Unique | Défaut | Source | Sensibilité | Définition |
|---|---|---|---|---|---|---|---|
| `user_id` | uuid | oui | PK avec `role_code` | aucun | application | personnelle | Compte |
| `role_code` | text | oui | PK avec `user_id` | aucun | application | interne | Rôle |
| `granted_by` | uuid | non | non | aucun | application | personnelle | Auteur de l'attribution |
| `granted_at` | timestamptz | oui | non | `now()` | base | interne | Date d'attribution |
| `is_bootstrap` | boolean | oui | non | `false` | exploitant | interne | Amorçage sans auteur |

`user_id` : `CASCADE`. `role_code` : `RESTRICT`, un rôle attribué ne disparaît pas. `granted_by` : `SET NULL`, l'attribution survit à son auteur.

`granted_by` diffère toujours de `user_id`. À l'insertion, `granted_by` est obligatoire. Seul le propriétaire du schéma peut insérer sans auteur, avec `is_bootstrap = true`. Le premier `super_admin` se crée ainsi, avec `DATABASE_MIGRATION_URL`.

## `admin_action_approval`

Demande soumise au double contrôle.

| Colonne | Type | Obligatoire | Unique | Défaut | Source | Sensibilité | Définition |
|---|---|---|---|---|---|---|---|
| `id` | uuid | oui | PK | `gen_random_uuid()` | base | interne | Identifiant technique |
| `kind` | text | oui | non | aucun | application | interne | Type d'action (liste fermée) |
| `payload` | jsonb | oui | non | aucun | application | personnelle | Paramètres de l'action, sans secret |
| `payload_hash` | text | oui | non | aucun | application | interne | SHA-256 hexadécimal du contenu |
| `amount` | numeric(18,4) | non | non | aucun | application | interne | Positif ou nul. Obligatoire et positif pour `refund` |
| `currency` | char(3) | non | non | aucun | application | interne | ISO 4217, présent si `amount` existe |
| `requested_by` | uuid | oui | non | aucun | application | personnelle | Demandeur |
| `approved_by` | uuid | non | non | aucun | application | personnelle | Second acteur, différent du demandeur |
| `approval_status` | text | oui | non | `pending` | application | interne | `pending`, `approved`, `rejected`, `expired`, `executed`, `cancelled` |
| `correlation_id` | text | oui | non | aucun | application | interne | Trace de la requête |
| `expires_at` | timestamptz | oui | non | aucun | application | interne | Fin de validité, après `created_at` |
| `executed_at` | timestamptz | non | non | aucun | trigger | interne | Exécution |
| `execution_ref` | text | non | oui | aucun | application | interne | Référence du résultat |
| `created_at` | timestamptz | oui | non | `now()` | base | interne | Date de création |

`approved` et `executed` exigent `approved_by`. `executed` exige aussi la date et la référence. Une seule demande en attente par type, demandeur et contenu. `requested_by` et `approved_by` : `RESTRICT` (historique financier).

Un trigger impose les règles suivantes, propriétaire compris :

1. Une demande s'insère en `pending`.
2. `pending` mène à `approved`, `rejected`, `expired` ou `cancelled`.
3. `approved` mène à `executed`, `expired` ou `cancelled`. Les autres statuts sont finaux.
4. Le contenu, le montant, la devise, le demandeur et l'expiration sont immuables.
5. `approved_by` s'écrit une fois, au passage à `approved`.
6. Aucune approbation ni exécution n'a lieu après `expires_at`.
7. `DELETE` et `TRUNCATE` sont interdits.

## `audit_log`

Journal en ajout seul.

| Colonne | Type | Obligatoire | Unique | Défaut | Source | Sensibilité | Définition |
|---|---|---|---|---|---|---|---|
| `id` | bigint | oui | PK | séquence | trigger | interne | Ordre de la chaîne |
| `occurred_at` | timestamptz | oui | non | `now()` | trigger | interne | Date de l'événement. La valeur du client est ignorée |
| `actor_id` | uuid | non | non | aucun | application | personnelle | Acteur, sans clé étrangère : le journal survit au compte |
| `actor_role` | text | non | non | aucun | application | interne | Rôle de l'acteur, vide si anonyme |
| `action` | text | oui | non | aucun | application | interne | Action |
| `object_type` | text | oui | non | aucun | application | interne | Type d'objet |
| `object_id` | text | oui | non | aucun | application | interne | Identifiant de l'objet |
| `result` | text | oui | non | aucun | application | interne | `success`, `failure`, `denied` ou `ignored` |
| `correlation_id` | text | oui | non | aucun | application | interne | Trace de la requête |
| `ip_hash` | text | non | non | aucun | application | personnelle | Empreinte de l'adresse IP |
| `metadata` | jsonb | oui | non | `{}` | application | personnelle | Contexte, sans secret ni donnée de carte |
| `prev_hash` | text | non | oui | aucun | trigger | interne | Hash de la ligne précédente, vide pour la première |
| `entry_hash` | text | oui | oui | aucun | trigger | interne | SHA-256 de la ligne (`audit_entry_hash`) |

1. Les triggers refusent `UPDATE`, `DELETE` et `TRUNCATE`.
2. Le propriétaire de la table peut désactiver les triggers. L'application se connecte donc avec un compte membre de `fanours_app`.
3. Un verrou consultatif sérialise les écritures. Une transaction doit écrire l'audit juste avant son `COMMIT`.
4. Une transaction `REPEATABLE READ` ou `SERIALIZABLE` peut échouer sur `uq_audit_log_prev_hash`. Elle doit alors recommencer.
5. Une nouvelle colonne doit être nullable et sans défaut. Sinon les anciens hash ne se vérifient plus.
6. Le hash ne protège pas contre la suppression des dernières lignes (voir les limites de sécurité connues).

Vérification : `SELECT count(*) FROM public.audit_log a WHERE a.entry_hash <> public.audit_entry_hash(a);` puis comparer chaque `prev_hash` au `entry_hash` précédent.

## `outbox_event`

Événement métier à publier.

| Colonne | Type | Obligatoire | Unique | Défaut | Source | Sensibilité | Définition |
|---|---|---|---|---|---|---|---|
| `id` | uuid | oui | PK | `gen_random_uuid()` | base | interne | Identifiant technique |
| `event_type` | text | oui | non | aucun | application | interne | Nom de l'événement |
| `aggregate_type` | text | oui | non | aucun | application | interne | Type d'agrégat |
| `aggregate_id` | text | oui | non | aucun | application | interne | Identifiant d'agrégat |
| `payload` | jsonb | oui | non | `{}` | application | personnelle | Données, sans secret ni donnée de carte |
| `idempotency_key` | text | oui | oui | aucun | application | interne | Clé producteur |
| `state` | text | oui | non | `pending` | application | interne | `pending`, `published`, `failed`, `dead` |
| `attempts` | integer | oui | non | `0` | application | interne | Tentatives, positif ou nul |
| `available_at` | timestamptz | oui | non | `now()` | base | interne | Prochaine publication possible |
| `event_version` | integer | oui | non | `1` | application | interne | Version du contrat de l'événement |
| `correlation_id` | text | oui | non | vide | application | interne | Trace de la requête d'origine |
| `published_at` | timestamptz | non | non | aucun | application | interne | Obligatoire si `published` |
| `last_error` | text | non | non | aucun | application | interne | Dernière erreur, sans secret |
| `created_at` | timestamptz | oui | non | `now()` | base | interne | Date de création |



## `consumed_event`

Événement déjà traité par un consommateur.

| Colonne | Type | Obligatoire | Unique | Défaut | Source | Sensibilité | Définition |
|---|---|---|---|---|---|---|---|
| `event_id` | uuid | oui | PK avec `consumer` | aucun | application | interne | Événement |
| `consumer` | text | oui | PK avec `event_id` | aucun | application | interne | Nom du consommateur |
| `consumed_at` | timestamptz | oui | non | `now()` | base | interne | Date de traitement |

Aucune clé étrangère vers `outbox_event` : la purge de l'un ne bloque pas l'autre.

# Tables de commerce (Phase 2)

Migrations 0008 à 0015. Miroir typé : `packages/db/src/schema-commerce.ts`. Montants en `numeric`, convertis en unités mineures par l'application. Les contraintes `CHECK` et `ON DELETE` sont dans les migrations.

## `cart`

Droits de `fanours_app` : DELETE, INSERT, SELECT, UPDATE.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `id` | uuid | oui | `gen_random_uuid()` | PRIMARY KEY (id) |
| `user_id` | uuid | non | aucun | FOREIGN KEY (user_id) REFERENCES "user"(id) ON DELETE CASCADE |
| `currency` | character(3) | oui | aucun | FOREIGN KEY (currency) REFERENCES currency(code) ON DELETE RESTRICT |
| `created_at` | timestamp with time zone | oui | `now()` |  |
| `updated_at` | timestamp with time zone | oui | `now()` |  |

## `cart_item`

Droits de `fanours_app` : DELETE, INSERT, SELECT, UPDATE.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `id` | uuid | oui | `gen_random_uuid()` | PRIMARY KEY (id) |
| `cart_id` | uuid | oui | aucun | FOREIGN KEY (cart_id) REFERENCES cart(id) ON DELETE CASCADE ; UNIQUE (cart_id, variant_id) |
| `variant_id` | uuid | oui | aucun | FOREIGN KEY (variant_id) REFERENCES product_variant(id) ON DELETE RESTRICT ; UNIQUE (cart_id, variant_id) |
| `qty` | integer | oui | aucun |  |
| `price_snapshot` | jsonb | oui | `'{}'::jsonb` |  |
| `idempotency_key` | text | oui | aucun | UNIQUE (idempotency_key) |
| `created_at` | timestamp with time zone | oui | `now()` |  |
| `updated_at` | timestamp with time zone | oui | `now()` |  |

## `category`

Droits de `fanours_app` : DELETE, INSERT, SELECT, UPDATE.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `id` | uuid | oui | `gen_random_uuid()` | PRIMARY KEY (id) |
| `parent_id` | uuid | non | aucun | FOREIGN KEY (parent_id) REFERENCES category(id) ON DELETE RESTRICT |
| `position` | integer | oui | `0` |  |
| `image_key` | text | non | aucun |  |
| `is_active` | boolean | oui | `true` |  |
| `created_at` | timestamp with time zone | oui | `now()` |  |
| `updated_at` | timestamp with time zone | oui | `now()` |  |

## `category_translation`

Droits de `fanours_app` : DELETE, INSERT, SELECT, UPDATE.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `category_id` | uuid | oui | aucun | FOREIGN KEY (category_id) REFERENCES category(id) ON DELETE CASCADE ; PRIMARY KEY (category_id, locale) |
| `locale` | text | oui | aucun | PRIMARY KEY (category_id, locale) ; UNIQUE (locale, slug) |
| `name` | text | oui | aucun |  |
| `slug` | text | oui | aucun | UNIQUE (locale, slug) |
| `description` | text | oui | `''::text` |  |

## `currency`

Droits de `fanours_app` : SELECT.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `code` | character(3) | oui | aucun | PRIMARY KEY (code) |
| `is_enabled` | boolean | oui | `false` |  |

## `customer_price_rule`

Droits de `fanours_app` : INSERT, SELECT.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `id` | uuid | oui | `gen_random_uuid()` | PRIMARY KEY (id) |
| `customer_id` | uuid | oui | aucun | FOREIGN KEY (customer_id) REFERENCES "user"(id) ON DELETE CASCADE ; UNIQUE NULLS NOT DISTINCT (customer_id, product_id, variant_id, currency, min_qty, valid_from) |
| `product_id` | uuid | oui | aucun | FOREIGN KEY (product_id) REFERENCES product(id) ON DELETE CASCADE ; FOREIGN KEY (product_id, variant_id) REFERENCES product_variant(product_id, id) ON DELETE CASCADE ; UNIQUE NULLS NOT DISTINCT (customer_id, product_id, variant_id, currency, min_qty, valid_from) |
| `variant_id` | uuid | non | aucun | FOREIGN KEY (product_id, variant_id) REFERENCES product_variant(product_id, id) ON DELETE CASCADE ; UNIQUE NULLS NOT DISTINCT (customer_id, product_id, variant_id, currency, min_qty, valid_from) |
| `min_qty` | integer | oui | `1` | UNIQUE NULLS NOT DISTINCT (customer_id, product_id, variant_id, currency, min_qty, valid_from) |
| `unit_price` | numeric(18,4) | non | aucun |  |
| `discount_bps` | integer | non | aucun |  |
| `currency` | character(3) | oui | aucun | FOREIGN KEY (currency) REFERENCES currency(code) ON DELETE RESTRICT ; UNIQUE NULLS NOT DISTINCT (customer_id, product_id, variant_id, currency, min_qty, valid_from) |
| `priority` | integer | oui | `3` |  |
| `approval_id` | uuid | non | aucun | FOREIGN KEY (approval_id) REFERENCES admin_action_approval(id) ON DELETE RESTRICT |
| `closed_approval_id` | uuid | non | aucun | FOREIGN KEY (closed_approval_id) REFERENCES admin_action_approval(id) ON DELETE RESTRICT |
| `valid_from` | timestamp with time zone | oui | `now()` | UNIQUE NULLS NOT DISTINCT (customer_id, product_id, variant_id, currency, min_qty, valid_from) |
| `valid_to` | timestamp with time zone | non | aucun |  |
| `created_at` | timestamp with time zone | oui | `now()` |  |

## `email_delivery`

Droits de `fanours_app` : INSERT, SELECT, UPDATE.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `id` | uuid | oui | `gen_random_uuid()` | PRIMARY KEY (id) |
| `template_key` | text | oui | aucun |  |
| `to_email` | text | oui | aucun |  |
| `template_version` | integer | oui | aucun |  |
| `locale` | text | oui | aucun |  |
| `idempotency_key` | text | oui | aucun | UNIQUE (idempotency_key) |
| `status` | text | oui | `'pending'::text` |  |
| `provider_message_id` | text | non | aucun |  |
| `sent_at` | timestamp with time zone | non | aucun |  |
| `created_at` | timestamp with time zone | oui | `now()` |  |

## `email_template`

Droits de `fanours_app` : SELECT.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `template_key` | text | oui | aucun | PRIMARY KEY (template_key, locale, version) |
| `locale` | text | oui | aucun | PRIMARY KEY (template_key, locale, version) |
| `version` | integer | oui | aucun | PRIMARY KEY (template_key, locale, version) |
| `subject` | text | oui | aucun |  |
| `body_html` | text | oui | aucun |  |

## `home_slide`

Droits de `fanours_app` : DELETE, INSERT, SELECT, UPDATE.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `id` | uuid | oui | `gen_random_uuid()` | PRIMARY KEY (id) |
| `image_key` | text | oui | aucun |  |
| `link_path` | text | oui | aucun |  |
| `position` | integer | oui | `0` |  |
| `is_active` | boolean | oui | `true` |  |
| `starts_at` | timestamp with time zone | non | aucun |  |
| `ends_at` | timestamp with time zone | non | aucun |  |
| `created_at` | timestamp with time zone | oui | `now()` |  |
| `updated_at` | timestamp with time zone | oui | `now()` |  |

## `home_slide_translation`

Droits de `fanours_app` : DELETE, INSERT, SELECT, UPDATE.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `slide_id` | uuid | oui | aucun | PRIMARY KEY (slide_id, locale) ; FOREIGN KEY (slide_id) REFERENCES home_slide(id) ON DELETE CASCADE |
| `locale` | text | oui | aucun | PRIMARY KEY (slide_id, locale) |
| `title` | text | oui | aucun |  |
| `cta_label` | text | oui | aucun |  |

## `inventory_item`

Droits de `fanours_app` : INSERT, SELECT, UPDATE.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `id` | uuid | oui | `gen_random_uuid()` | PRIMARY KEY (id) |
| `warehouse_id` | uuid | oui | aucun | FOREIGN KEY (warehouse_id) REFERENCES warehouse(id) ON DELETE RESTRICT ; UNIQUE (warehouse_id, variant_id) |
| `variant_id` | uuid | oui | aucun | FOREIGN KEY (variant_id) REFERENCES product_variant(id) ON DELETE RESTRICT ; UNIQUE (warehouse_id, variant_id) |
| `on_hand` | integer | oui | `0` |  |
| `reserved` | integer | oui | `0` |  |
| `damaged` | integer | oui | `0` |  |
| `in_quality_control` | integer | oui | `0` |  |
| `incoming` | integer | oui | `0` |  |
| `safety_stock` | integer | oui | `0` |  |
| `updated_at` | timestamp with time zone | oui | `now()` |  |

## `inventory_movement`

Droits de `fanours_app` : INSERT, SELECT.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `id` | uuid | oui | `gen_random_uuid()` | PRIMARY KEY (id) |
| `item_id` | uuid | oui | aucun | FOREIGN KEY (item_id) REFERENCES inventory_item(id) ON DELETE RESTRICT |
| `kind` | text | oui | aucun |  |
| `qty` | integer | oui | aucun |  |
| `reason` | text | oui | aucun |  |
| `actor_id` | uuid | non | aucun |  |
| `reservation_id` | uuid | non | aucun | FOREIGN KEY (reservation_id) REFERENCES stock_reservation(id) ON DELETE RESTRICT |
| `idempotency_key` | text | non | aucun | UNIQUE (idempotency_key) |
| `occurred_at` | timestamp with time zone | oui | `now()` |  |

## `invoice`

Droits de `fanours_app` : INSERT, SELECT, UPDATE.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `id` | uuid | oui | `gen_random_uuid()` | PRIMARY KEY (id) |
| `number` | text | oui | aucun | UNIQUE (number) |
| `order_id` | uuid | oui | aucun | FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT ; UNIQUE (order_id, type) |
| `type` | text | oui | aucun | UNIQUE (order_id, type) |
| `currency` | character(3) | oui | aucun | FOREIGN KEY (currency) REFERENCES currency(code) ON DELETE RESTRICT |
| `total` | numeric(18,4) | oui | aucun |  |
| `issued_at` | timestamp with time zone | oui | `now()` |  |
| `pdf_storage_key` | text | non | aucun |  |
| `locale` | text | oui | aucun |  |
| `template_version` | text | oui | aucun |  |
| `seq` | integer | oui | aucun |  |

## `notification`

Centre de notifications du compte. `type` est un déclencheur de `TRIGGERS` (packages/domain). `payload` : `path`, `reference`, et pour une commande `orderId`, `orderNumber`, `amountMinor`, `currency`. `dedupe_key` (unique) : un fait, une ligne.

Droits de `fanours_app` : INSERT, SELECT, UPDATE.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `id` | uuid | oui | `gen_random_uuid()` | PRIMARY KEY (id) |
| `user_id` | uuid | oui | aucun | FOREIGN KEY (user_id) REFERENCES "user"(id) ON DELETE CASCADE |
| `type` | text | oui | aucun |  |
| `channel` | text | oui | `'in_app'::text` |  |
| `payload` | jsonb | oui | aucun |  |
| `locale` | text | oui | `'fr-FR'::text` |  |
| `read_at` | timestamp with time zone | non | aucun |  |
| `created_at` | timestamp with time zone | oui | `now()` |  |
| `dedupe_key` | text | non | aucun | UNIQUE (dedupe_key) |

## `notification_preference`

Droits de `fanours_app` : DELETE, INSERT, SELECT, UPDATE.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `user_id` | uuid | oui | aucun | PRIMARY KEY (user_id, type, channel) ; FOREIGN KEY (user_id) REFERENCES "user"(id) ON DELETE CASCADE |
| `type` | text | oui | aucun | PRIMARY KEY (user_id, type, channel) |
| `channel` | text | oui | aucun | PRIMARY KEY (user_id, type, channel) |
| `enabled` | boolean | oui | `true` |  |

## `order_line`

Droits de `fanours_app` : INSERT, SELECT.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `id` | uuid | oui | `gen_random_uuid()` | PRIMARY KEY (id) |
| `order_id` | uuid | oui | aucun | FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT |
| `variant_id` | uuid | oui | aucun | FOREIGN KEY (variant_id) REFERENCES product_variant(id) ON DELETE RESTRICT |
| `sku` | text | oui | aucun |  |
| `qty` | integer | oui | aucun |  |
| `unit_price` | numeric(18,4) | oui | aucun |  |
| `price_tier_ref` | jsonb | oui | aucun |  |
| `tax_amount` | numeric(18,4) | oui | `0` |  |
| `duty_amount` | numeric(18,4) | oui | `0` |  |
| `line_total` | numeric(18,4) | oui | aucun |  |
| `snapshot` | jsonb | oui | `'{}'::jsonb` |  |

## `order_status_event`

Droits de `fanours_app` : INSERT, SELECT.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `id` | uuid | oui | `gen_random_uuid()` | PRIMARY KEY (id) |
| `order_id` | uuid | oui | aucun | FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT |
| `from_status` | text | oui | aucun |  |
| `to_status` | text | oui | aucun |  |
| `actor_type` | text | oui | aucun |  |
| `actor_id` | uuid | non | aucun |  |
| `reason` | text | non | aucun |  |
| `correlation_id` | text | oui | aucun |  |
| `occurred_at` | timestamp with time zone | oui | `now()` |  |

## `orders`

Droits de `fanours_app` : INSERT, SELECT, UPDATE.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `id` | uuid | oui | `gen_random_uuid()` | PRIMARY KEY (id) |
| `number` | text | oui | aucun | UNIQUE (number) |
| `user_id` | uuid | oui | aucun | FOREIGN KEY (user_id) REFERENCES "user"(id) ON DELETE RESTRICT |
| `status` | text | oui | `'draft'::text` |  |
| `currency` | character(3) | oui | aucun | FOREIGN KEY (currency) REFERENCES currency(code) ON DELETE RESTRICT |
| `total_amount` | numeric(18,4) | oui | aucun |  |
| `refunded_amount` | numeric(18,4) | oui | `0` |  |
| `idempotency_key` | text | oui | aucun | UNIQUE (idempotency_key) |
| `incoterm` | text | oui | aucun |  |
| `sales_mode` | text | oui | aucun |  |
| `destination_country` | character(2) | oui | aucun |  |
| `snapshot` | jsonb | oui | aucun |  |
| `placed_at` | timestamp with time zone | non | aucun |  |
| `paid_at` | timestamp with time zone | non | aucun |  |
| `created_at` | timestamp with time zone | oui | `now()` |  |
| `updated_at` | timestamp with time zone | oui | `now()` |  |

## `payment`

Droits de `fanours_app` : INSERT, SELECT, UPDATE.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `id` | uuid | oui | `gen_random_uuid()` | PRIMARY KEY (id) |
| `order_id` | uuid | oui | aucun | FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT |
| `provider` | text | oui | aucun | UNIQUE (provider, provider_payment_id) |
| `provider_payment_id` | text | non | aucun | UNIQUE (provider, provider_payment_id) |
| `method` | text | oui | aucun |  |
| `currency` | character(3) | oui | aucun | FOREIGN KEY (currency) REFERENCES currency(code) ON DELETE RESTRICT |
| `amount` | numeric(18,4) | oui | aucun |  |
| `status` | text | oui | `'pending'::text` |  |
| `idempotency_key` | text | oui | aucun | UNIQUE (idempotency_key) |
| `paid_at` | timestamp with time zone | non | aucun |  |
| `created_at` | timestamp with time zone | oui | `now()` |  |
| `updated_at` | timestamp with time zone | oui | `now()` |  |

## `payment_event`

Droits de `fanours_app` : INSERT, SELECT, UPDATE.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `id` | uuid | oui | `gen_random_uuid()` | PRIMARY KEY (id) |
| `payment_id` | uuid | non | aucun | FOREIGN KEY (payment_id) REFERENCES payment(id) ON DELETE RESTRICT |
| `provider` | text | oui | aucun | UNIQUE (provider, provider_event_id) |
| `provider_event_id` | text | oui | aucun | UNIQUE (provider, provider_event_id) |
| `type` | text | oui | aucun |  |
| `raw_payload` | jsonb | oui | aucun |  |
| `signature_valid` | boolean | oui | aucun |  |
| `received_at` | timestamp with time zone | oui | `now()` |  |
| `processed_at` | timestamp with time zone | non | aucun |  |
| `processing_result` | text | non | aucun |  |

## `price_tier`

Droits de `fanours_app` : INSERT, SELECT.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `id` | uuid | oui | `gen_random_uuid()` | PRIMARY KEY (id) |
| `product_id` | uuid | oui | aucun | FOREIGN KEY (product_id, variant_id) REFERENCES product_variant(product_id, id) ON DELETE CASCADE ; FOREIGN KEY (product_id) REFERENCES product(id) ON DELETE CASCADE |
| `variant_id` | uuid | non | aucun | FOREIGN KEY (product_id, variant_id) REFERENCES product_variant(product_id, id) ON DELETE CASCADE |
| `channel` | text | oui | aucun |  |
| `currency` | character(3) | oui | aucun | FOREIGN KEY (currency) REFERENCES currency(code) ON DELETE RESTRICT |
| `min_qty` | integer | oui | aucun |  |
| `max_qty` | integer | non | aucun |  |
| `unit_price` | numeric(18,4) | oui | aucun |  |
| `valid_from` | timestamp with time zone | oui | `now()` |  |
| `valid_to` | timestamp with time zone | non | aucun |  |
| `approval_id` | uuid | non | aucun | FOREIGN KEY (approval_id) REFERENCES admin_action_approval(id) ON DELETE RESTRICT |
| `closed_approval_id` | uuid | non | aucun | FOREIGN KEY (closed_approval_id) REFERENCES admin_action_approval(id) ON DELETE RESTRICT |
| `created_at` | timestamp with time zone | oui | `now()` |  |

## `product`

Droits de `fanours_app` : INSERT, SELECT, UPDATE.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `id` | uuid | oui | `gen_random_uuid()` | PRIMARY KEY (id) |
| `sku` | text | oui | aucun | UNIQUE (sku) |
| `status` | text | oui | `'draft'::text` |  |
| `sales_modes` | text[] | oui | aucun |  |
| `moq` | integer | oui | aucun |  |
| `order_multiple` | integer | oui | aucun |  |
| `category_id` | uuid | non | aucun | FOREIGN KEY (category_id) REFERENCES category(id) ON DELETE RESTRICT |
| `is_featured` | boolean | oui | `false` |  |
| `position` | integer | oui | `0` |  |
| `origin_country` | character(2) | oui | aucun |  |
| `hs_code` | text | non | aucun |  |
| `net_weight_g` | integer | oui | aucun |  |
| `gross_weight_g` | integer | oui | aucun |  |
| `length_mm` | integer | oui | aucun |  |
| `width_mm` | integer | oui | aucun |  |
| `height_mm` | integer | oui | aucun |  |
| `prep_delay_min_days` | integer | oui | `0` |  |
| `prep_delay_max_days` | integer | oui | `0` |  |
| `restock_lead_days` | integer | oui | `0` |  |
| `required_documents` | text[] | oui | `'{}'::text[]` |  |
| `created_at` | timestamp with time zone | oui | `now()` |  |
| `updated_at` | timestamp with time zone | oui | `now()` |  |

## `product_compliance`

Droits de `fanours_app` : INSERT, SELECT, UPDATE.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `id` | uuid | oui | `gen_random_uuid()` | PRIMARY KEY (id) |
| `product_id` | uuid | oui | aucun | FOREIGN KEY (product_id, variant_id) REFERENCES product_variant(product_id, id) ON DELETE CASCADE ; FOREIGN KEY (product_id) REFERENCES product(id) ON DELETE CASCADE ; UNIQUE NULLS NOT DISTINCT (product_id, variant_id) |
| `variant_id` | uuid | non | aucun | FOREIGN KEY (product_id, variant_id) REFERENCES product_variant(product_id, id) ON DELETE CASCADE ; UNIQUE NULLS NOT DISTINCT (product_id, variant_id) |
| `hs_code_proposed` | text | non | aucun |  |
| `hs_code_validated` | text | non | aucun |  |
| `hs_version` | text | non | aucun |  |
| `hs_authority` | text | non | aucun |  |
| `origin_country` | character(2) | oui | aucun |  |
| `restricted_countries` | text[] | oui | `'{}'::text[]` |  |
| `required_documents` | text[] | oui | `'{}'::text[]` |  |
| `notes` | text | non | aucun |  |
| `reviewed_by` | uuid | non | aucun | FOREIGN KEY (reviewed_by) REFERENCES "user"(id) ON DELETE SET NULL |
| `reviewed_at` | timestamp with time zone | non | aucun |  |

## `product_media`

Droits de `fanours_app` : DELETE, INSERT, SELECT, UPDATE.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `id` | uuid | oui | `gen_random_uuid()` | PRIMARY KEY (id) |
| `product_id` | uuid | oui | aucun | FOREIGN KEY (product_id, variant_id) REFERENCES product_variant(product_id, id) ON DELETE CASCADE ; FOREIGN KEY (product_id) REFERENCES product(id) ON DELETE CASCADE |
| `variant_id` | uuid | non | aucun | FOREIGN KEY (product_id, variant_id) REFERENCES product_variant(product_id, id) ON DELETE CASCADE |
| `storage_key` | text | oui | aucun | UNIQUE (storage_key) |
| `media_type` | text | oui | `'image'::text` |  |
| `position` | integer | oui | `0` |  |
| `alt` | jsonb | oui | `'{}'::jsonb` |  |
| `width` | integer | non | aucun |  |
| `height` | integer | non | aucun |  |

## `product_translation`

Droits de `fanours_app` : INSERT, SELECT, UPDATE.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `product_id` | uuid | oui | aucun | PRIMARY KEY (product_id, locale) ; FOREIGN KEY (product_id) REFERENCES product(id) ON DELETE CASCADE |
| `locale` | text | oui | aucun | PRIMARY KEY (product_id, locale) ; UNIQUE (locale, slug) |
| `name` | text | oui | aucun |  |
| `short_desc` | text | oui | `''::text` |  |
| `description` | text | oui | `''::text` |  |
| `slug` | text | oui | aucun | UNIQUE (locale, slug) |
| `seo_title` | text | non | aucun |  |
| `seo_desc` | text | non | aucun |  |
| `search_vector` | tsvector | non | `((setweight(to_tsvector('simple'::regconfig, fold_text(name)), 'A'::"char") \|\| setweight(to_tsvector('simple'::regconfig, fold_text(short_desc)), 'B'::"char")) \|\| setweight(to_tsvector('simple'::regconfig, fold_text(description)), 'C'::"char"))` |  |

## `product_variant`

Droits de `fanours_app` : INSERT, SELECT, UPDATE.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `id` | uuid | oui | `gen_random_uuid()` | PRIMARY KEY (id) ; UNIQUE (product_id, id) |
| `product_id` | uuid | oui | aucun | FOREIGN KEY (product_id) REFERENCES product(id) ON DELETE CASCADE ; UNIQUE (product_id, id) |
| `sku` | text | oui | aucun | UNIQUE (sku) |
| `attributes` | jsonb | oui | `'{}'::jsonb` |  |
| `barcode` | text | non | aucun |  |
| `weight_g` | integer | non | aucun |  |
| `moq` | integer | non | aucun |  |
| `order_multiple` | integer | non | aucun |  |
| `is_active` | boolean | oui | `true` |  |

## `refund`

Droits de `fanours_app` : INSERT, SELECT, UPDATE.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `id` | uuid | oui | `gen_random_uuid()` | PRIMARY KEY (id) |
| `payment_id` | uuid | oui | aucun | FOREIGN KEY (payment_id) REFERENCES payment(id) ON DELETE RESTRICT |
| `provider_refund_id` | text | non | aucun | UNIQUE (provider_refund_id) |
| `amount` | numeric(18,4) | oui | aucun |  |
| `currency` | character(3) | oui | aucun | FOREIGN KEY (currency) REFERENCES currency(code) ON DELETE RESTRICT |
| `reason` | text | oui | aucun |  |
| `status` | text | oui | `'pending'::text` |  |
| `requested_by` | uuid | oui | aucun | FOREIGN KEY (requested_by) REFERENCES "user"(id) ON DELETE RESTRICT |
| `approved_by` | uuid | non | aucun | FOREIGN KEY (approved_by) REFERENCES "user"(id) ON DELETE RESTRICT |
| `idempotency_key` | text | oui | aucun | UNIQUE (idempotency_key) |
| `created_at` | timestamp with time zone | oui | `now()` |  |
| `updated_at` | timestamp with time zone | oui | `now()` |  |

## `stock_reservation`

Droits de `fanours_app` : INSERT, SELECT, UPDATE.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `id` | uuid | oui | `gen_random_uuid()` | PRIMARY KEY (id) |
| `cart_id` | uuid | oui | aucun | FOREIGN KEY (cart_id) REFERENCES cart(id) ON DELETE RESTRICT |
| `variant_id` | uuid | oui | aucun | FOREIGN KEY (variant_id) REFERENCES product_variant(id) ON DELETE RESTRICT |
| `warehouse_id` | uuid | oui | aucun | FOREIGN KEY (warehouse_id) REFERENCES warehouse(id) ON DELETE RESTRICT |
| `qty` | integer | oui | aucun |  |
| `state` | text | oui | `'held'::text` |  |
| `expires_at` | timestamp with time zone | oui | aucun |  |
| `idempotency_key` | text | oui | aucun | UNIQUE (idempotency_key) |
| `created_at` | timestamp with time zone | oui | `now()` |  |

## `warehouse`

Droits de `fanours_app` : INSERT, SELECT, UPDATE.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `id` | uuid | oui | `gen_random_uuid()` | PRIMARY KEY (id) |
| `code` | text | oui | aucun | UNIQUE (code) |
| `name` | text | oui | aucun |  |
| `country` | character(2) | oui | aucun |  |
| `timezone` | text | oui | `'UTC'::text` |  |

## `webhook_event`

Droits de `fanours_app` : INSERT, SELECT, UPDATE.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `id` | uuid | oui | `gen_random_uuid()` | PRIMARY KEY (id) |
| `provider` | text | oui | aucun | UNIQUE (provider, provider_event_id) |
| `provider_event_id` | text | oui | aucun | UNIQUE (provider, provider_event_id) |
| `type` | text | oui | aucun |  |
| `signature_valid` | boolean | oui | aucun |  |
| `payload` | jsonb | oui | aucun |  |
| `status` | text | oui | `'received'::text` |  |
| `attempts` | integer | oui | `0` |  |
| `last_error` | text | non | aucun |  |
| `received_at` | timestamp with time zone | oui | `now()` |  |

## `trade_country`

Droits de `fanours_app` : INSERT, SELECT. UPDATE limité aux colonnes : approval_id, currencies, incoterms, required_documents, required_rule_types, restricted_categories, revision, sales_status, status_reason, tax_id_required, updated_at.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `code` | character(2) | oui | aucun | PRIMARY KEY (code) |
| `sales_status` | text | oui | `'quote_only'::text` |  |
| `required_rule_types` | text[] | oui | `'{vat,duty}'::text[]` |  |
| `revision` | integer | oui | `1` |  |
| `approval_id` | uuid | non | aucun | FOREIGN KEY (approval_id) REFERENCES admin_action_approval(id) ON DELETE RESTRICT |
| `updated_at` | timestamp with time zone | oui | `now()` |  |
| `incoterms` | text[] | oui | `'{DAP}'::text[]` | CHECK liste Incoterms |
| `currencies` | text[] | oui | `'{}'::text[]` (vide : aucune limite) |  |
| `restricted_categories` | uuid[] | oui | `'{}'::uuid[]` |  |
| `required_documents` | text[] | oui | `'{}'::text[]` |  |
| `tax_id_required` | boolean | oui | `false` |  |
| `status_reason` | text | non | aucun | exigé par l'API pour `blocked` |

## `country_registry`

Droits de `fanours_app` : SELECT. Pays des marchés (ONU M49), sans aucune règle.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `code` | character(2) | oui | aucun | PRIMARY KEY (code) |
| `region` | text | oui | aucun | CHECK europe, africa, asia |

## `trade_rule`

Droits de `fanours_app` : INSERT, SELECT. UPDATE limité aux colonnes : closed_approval_id, is_active.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `id` | uuid | oui | `gen_random_uuid()` | PRIMARY KEY (id) |
| `key` | text | oui | aucun | UNIQUE (key) |
| `country_code` | character(2) | oui | aucun |  |
| `rule_type` | text | oui | aucun |  |
| `scope` | text | oui | aucun |  |
| `category_id` | uuid | non | aucun | FOREIGN KEY (category_id) REFERENCES category(id) ON DELETE RESTRICT |
| `product_id` | uuid | non | aucun | FOREIGN KEY (product_id) REFERENCES product(id) ON DELETE RESTRICT |
| `hs_prefix` | text | non | aucun |  |
| `priority` | integer | oui | `100` |  |
| `is_active` | boolean | oui | `true` |  |
| `approval_id` | uuid | non | aucun | FOREIGN KEY (approval_id) REFERENCES admin_action_approval(id) ON DELETE RESTRICT |
| `closed_approval_id` | uuid | non | aucun | FOREIGN KEY (closed_approval_id) REFERENCES admin_action_approval(id) ON DELETE RESTRICT |
| `created_at` | timestamp with time zone | oui | `now()` |  |
| `sales_mode` | text | non | aucun | CHECK wholesale, retail |
| `incoterm` | text | non | aucun | CHECK liste Incoterms |

## `trade_rule_version`

Droits de `fanours_app` : INSERT, SELECT. UPDATE limité aux colonnes : closed_approval_id, valid_to.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `id` | uuid | oui | `gen_random_uuid()` | PRIMARY KEY (id) |
| `trade_rule_id` | uuid | oui | aucun | FOREIGN KEY (trade_rule_id) REFERENCES trade_rule(id) ON DELETE RESTRICT ; UNIQUE (trade_rule_id, version_no) |
| `version_no` | integer | oui | aucun | UNIQUE (trade_rule_id, version_no) |
| `valid_from` | timestamp with time zone | oui | aucun |  |
| `valid_to` | timestamp with time zone | non | aucun |  |
| `calculation_mode` | text | oui | aucun |  |
| `taxable_base` | text | oui | `'goods'::text` |  |
| `rate_bps` | integer | non | aucun |  |
| `rate_low_bps` | integer | non | aucun |  |
| `rate_high_bps` | integer | non | aucun |  |
| `amount` | numeric(18,4) | non | aucun |  |
| `threshold_amount` | numeric(18,4) | non | aucun |  |
| `currency` | character(3) | non | aucun | FOREIGN KEY (currency) REFERENCES currency(code) ON DELETE RESTRICT |
| `certainty` | text | oui | `'incomplete'::text` |  |
| `note` | text | non | aucun |  |
| `source_url` | text | oui | aucun |  |
| `source_authority` | text | oui | aucun |  |
| `source_title` | text | oui | aucun |  |
| `source_consulted_at` | date | oui | aucun |  |
| `validated_by` | uuid | non | aucun | FOREIGN KEY (validated_by) REFERENCES "user"(id) ON DELETE RESTRICT |
| `validated_at` | timestamp with time zone | non | aucun |  |
| `review_due_at` | timestamp with time zone | non | aucun |  |
| `approval_id` | uuid | non | aucun | FOREIGN KEY (approval_id) REFERENCES admin_action_approval(id) ON DELETE RESTRICT |
| `closed_approval_id` | uuid | non | aucun | FOREIGN KEY (closed_approval_id) REFERENCES admin_action_approval(id) ON DELETE RESTRICT |
| `created_at` | timestamp with time zone | oui | `now()` |  |

## `compliance_alert`

Droits de `fanours_app` : INSERT, SELECT. UPDATE limité aux colonnes : resolved_at, resolved_by, status.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `id` | uuid | oui | `gen_random_uuid()` | PRIMARY KEY (id) |
| `rule_id` | uuid | oui | aucun | FOREIGN KEY (rule_id) REFERENCES trade_rule(id) ON DELETE RESTRICT |
| `kind` | text | oui | aucun |  |
| `severity` | text | oui | aucun |  |
| `status` | text | oui | `'open'::text` |  |
| `created_at` | timestamp with time zone | oui | `now()` |  |
| `resolved_at` | timestamp with time zone | non | aucun |  |
| `resolved_by` | uuid | non | aucun | FOREIGN KEY (resolved_by) REFERENCES "user"(id) ON DELETE SET NULL |

## `fx_rate`

Droits de `fanours_app` : INSERT, SELECT.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `base` | character(3) | oui | aucun | FOREIGN KEY (base) REFERENCES currency(code) ON DELETE RESTRICT ; PRIMARY KEY (base, quote, as_of) |
| `quote` | character(3) | oui | aucun | PRIMARY KEY (base, quote, as_of) ; FOREIGN KEY (quote) REFERENCES currency(code) ON DELETE RESTRICT |
| `rate` | numeric(20,10) | oui | aucun |  |
| `as_of` | timestamp with time zone | oui | aucun | PRIMARY KEY (base, quote, as_of) |
| `source` | text | oui | aucun |  |
| `created_at` | timestamp with time zone | oui | `now()` |  |

## `coupon`

Droits de `fanours_app` : INSERT, SELECT. UPDATE limité aux colonnes : amount, closed_approval_id, code, currency, ends_at, is_active, kind, max_redemptions, min_amount, percent_bps, redeemed_count, revision, starts_at, updated_at.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `id` | uuid | oui | `gen_random_uuid()` | PRIMARY KEY (id) |
| `code` | text | oui | aucun | UNIQUE (code) |
| `kind` | text | oui | aucun |  |
| `percent_bps` | integer | non | aucun |  |
| `amount` | numeric(18,4) | non | aucun |  |
| `currency` | character(3) | non | aucun | FOREIGN KEY (currency) REFERENCES currency(code) ON DELETE RESTRICT |
| `min_amount` | numeric(18,4) | non | aucun |  |
| `starts_at` | timestamp with time zone | non | aucun |  |
| `ends_at` | timestamp with time zone | non | aucun |  |
| `max_redemptions` | integer | non | aucun |  |
| `redeemed_count` | integer | oui | `0` |  |
| `is_active` | boolean | oui | `true` |  |
| `revision` | integer | oui | `1` |  |
| `approval_id` | uuid | non | aucun | FOREIGN KEY (approval_id) REFERENCES admin_action_approval(id) ON DELETE RESTRICT |
| `closed_approval_id` | uuid | non | aucun | FOREIGN KEY (closed_approval_id) REFERENCES admin_action_approval(id) ON DELETE RESTRICT |
| `created_at` | timestamp with time zone | oui | `now()` |  |
| `updated_at` | timestamp with time zone | oui | `now()` |  |

## `coupon_redemption`

Droits de `fanours_app` : INSERT, SELECT. UPDATE limité aux colonnes : released_at.

| Colonne | Type | Obligatoire | Défaut | Clés |
|---|---|---|---|---|
| `order_id` | uuid | oui | aucun | FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT ; PRIMARY KEY (order_id) |
| `coupon_id` | uuid | oui | aucun | FOREIGN KEY (coupon_id) REFERENCES coupon(id) ON DELETE RESTRICT |
| `user_id` | uuid | oui | aucun | FOREIGN KEY (user_id) REFERENCES "user"(id) ON DELETE RESTRICT |
| `amount` | numeric(18,4) | oui | aucun |  |
| `currency` | character(3) | oui | aucun | FOREIGN KEY (currency) REFERENCES currency(code) ON DELETE RESTRICT |
| `released_at` | timestamp with time zone | non | aucun |  |
| `created_at` | timestamp with time zone | oui | `now()` |  |

# Phase 3, parcours professionnel (migrations 0026 à 0029)

Les migrations restent la source de vérité pour les types et les contraintes. Cette partie dit ce que chaque donnée signifie.

| Table | Contenu | Règles principales | Suppression |
|---|---|---|---|
| `business_account` | Dossier professionnel, un par compte : raison sociale, nom commercial, pays, adresse, identifiant fiscal, téléphone, rôle, statut, groupe tarifaire, motif de revue | `UNIQUE (user_id)` ; « approuvé » et groupe tarifaire exigent une demande exécutée à deux | `CASCADE` avec le compte |
| `business_document` | Description d'un justificatif : type, nom, type MIME réel, taille, empreinte, clé de stockage, état d'analyse (`not_scanned` ou `clean`) | 10 Mo au maximum ; le fichier est chiffré hors de la base | `CASCADE` avec le dossier |
| `business_review_event` | Historique de la revue : auteur, action, note | Ajout seul | `CASCADE` avec le dossier |
| `quote_revision` | Offre d'un devis : numéro, contenu figé (lignes, frais, total), motif, validité, rédacteur, expéditeur | Contenu jamais réécrit ; `sent_by <> created_by` ; `(quote_id, revision_no)` unique | `RESTRICT` |
| `quote_message` | Échange sur un devis : auteur, texte, note interne | 1 à 2000 caractères ; ajout seul | `RESTRICT` |

Colonnes ajoutées :

1. `quote_request` : `updated_at` ; statuts `submitted`, `sent`, `negotiating`, `rejected`, `converted`, `closed`. « Expiré » se calcule à la lecture.
2. `orders` : `quote_id` (unique), `quote_revision_id`, `payment_terms`.
3. `customer_price_rule` : `price_group` ; chaque règle vise un client ou un groupe, jamais les deux.

Conservation : aucune durée n'est décidée pour les justificatifs ni pour les échanges.

# Phase 3, logistique et après-vente (migrations 0030 à 0034)

| Table | Contenu | Règles principales | Suppression |
|---|---|---|---|
| `shipment` | Envoi d'une commande : transporteur, numéro de suivi, statut, dossier d'export figé (`dossier` jsonb : lignes, colis, parties, valeurs), délai estimé | Un envoi par commande ; `(carrier, tracking_number)` unique ; seuls `status` et `updated_at` changent | `RESTRICT` |
| `tracking_event` | Événement de suivi : identifiant du transporteur, statut, date, lieu | `(shipment_id, provider_event_id)` unique ; ajout seul | `RESTRICT` |
| `hs_review` | Code SH proposé (6 chiffres), source, statut, demandeur, relecteur, note | Relecteur différent du demandeur ; décision unique ; une proposition en attente par article | `CASCADE` avec le produit |
| `return_request` | Demande de retour : motif, statut, note, décideur | Motif de 3 à 2000 caractères | `RESTRICT` |
| `return_item` | Ligne de commande retournée et quantité | Quantité positive | `RESTRICT` |
| `dispute` | Litige : catégorie, statut, équipe, motif de clôture ; `account_id` (FK `user`, `SET NULL`) pour une demande de suppression | Un litige ouvert par catégorie et par commande ; clos = motif obligatoire | `RESTRICT` |
| `dispute_message` | Message d'un litige : auteur, texte, note interne | 1 à 2000 caractères ; ajout seul | `RESTRICT` |

Migration 0033 : le déclencheur douanier compare aussi les conditions ajoutées par 0023 et 0024. Migration 0034 : `business_account.user_id` n'est plus modifiable par l'application.

Conservation : aucune durée n'est décidée pour les dossiers d'export ni pour les litiges.

# Phase 4, inventaire physique (migration 0038)

`inventory_item.reorder_point` : seuil de réapprovisionnement, entier positif ou nul, `0` par défaut.

| Table | Contenu | Règles principales | Suppression |
|---|---|---|---|
| `stock_count` | Inventaire d'un entrepôt : statut `open` ou `closed`, auteur et date d'ouverture et de clôture | Un seul inventaire ouvert par entrepôt ; clos = date de clôture obligatoire | `RESTRICT` |
| `stock_count_line` | Article compté : quantité attendue et quantité comptée | Une ligne par article et par inventaire ; quantité comptée positive ou nulle | `CASCADE` avec l'inventaire, `RESTRICT` sur l'article |
