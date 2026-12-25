# Dictionnaire de données (Phase 1)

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
| `resource` | text | oui | non | aucun | seed | interne | 1 des 13 ressources |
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
