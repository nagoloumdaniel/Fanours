# Dictionnaire de données (Phase 1)

Source de vérité : `packages/db/migrations/*.sql`. Miroir typé : `packages/db/src/schema.ts`.

## Conventions et limites

1. Les tables sont au singulier, les colonnes en `snake_case`.
2. Les identifiants sont des UUID v4 (`gen_random_uuid()`). Le cahier des charges préfère l'UUID v7. PostgreSQL 16 ne le génère pas.
3. La durée de conservation n'est pas décidée. Elle doit l'être avant la production, journal d'audit compris.
4. Les longueurs des textes libres sont bornées par l'application (Zod), pas par la base, sauf l'e-mail.
5. Les migrations créent les tables de la tâche 2. La tâche 9 ajoute `rbac_scope`.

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
| `email_normalized` | text | oui | parmi les comptes non supprimés | aucun | application | personnelle | E-mail en minuscules, sans espace autour |
| `email_verified_at` | timestamptz | non | non | aucun | application | personnelle | Preuve de possession de l'e-mail |
| `password_hash` | text | non | non | aucun | application | secrète | Hash Argon2id, vide pour un compte externe |
| `display_name` | text | non | non | aucun | utilisateur | personnelle | Nom affiché |
| `locale` | text | oui | non | `fr-FR` | utilisateur | personnelle | `fr-FR`, `en` ou `zh-CN` |
| `theme` | text | oui | non | `auto` | utilisateur | interne | `light`, `dark` ou `auto` |
| `status` | text | oui | non | `active` | application | interne | `active`, `suspended` ou `deleted` |
| `created_at` | timestamptz | oui | non | `now()` | base | interne | Date de création |
| `updated_at` | timestamptz | oui | non | `now()` | base | interne | Dernière modification, tenue par l'application |
| `deleted_at` | timestamptz | non | non | aucun | application | interne | Suppression logique |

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
| `code_hash` | text | oui | non | aucun | application | secrète | Hash Argon2id du code |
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
| `code` | text | oui | PK | aucun | seed | interne | `rôle:ressource:action` |
| `resource` | text | oui | non | aucun | seed | interne | 1 des 13 ressources |
| `action` | text | oui | non | aucun | seed | interne | 1 des 8 actions |
| `created_at` | timestamptz | oui | non | `now()` | base | interne | Date de création |

La matrice vit dans `packages/domain/src/permissions.ts`. Le refus est la règle par défaut. Aucune clé étrangère ne lie le rôle contenu dans `code` à `role`. Le seed n'efface pas une permission retirée de la matrice.

## `user_role`

Attribution d'un rôle à un compte (N:N).

| Colonne | Type | Obligatoire | Unique | Défaut | Source | Sensibilité | Définition |
|---|---|---|---|---|---|---|---|
| `user_id` | uuid | oui | PK avec `role_code` | aucun | application | personnelle | Compte |
| `role_code` | text | oui | PK avec `user_id` | aucun | application | interne | Rôle |
| `granted_by` | uuid | non | non | aucun | application | personnelle | Auteur de l'attribution |
| `granted_at` | timestamptz | oui | non | `now()` | base | interne | Date d'attribution |

`user_id` : `CASCADE`. `role_code` : `RESTRICT`, un rôle attribué ne disparaît pas. `granted_by` : `SET NULL`, l'attribution survit à son auteur.

## `admin_action_approval`

Demande soumise au double contrôle.

| Colonne | Type | Obligatoire | Unique | Défaut | Source | Sensibilité | Définition |
|---|---|---|---|---|---|---|---|
| `id` | uuid | oui | PK | `gen_random_uuid()` | base | interne | Identifiant technique |
| `kind` | text | oui | non | aucun | application | interne | Type d'action (liste fermée) |
| `payload` | jsonb | oui | non | aucun | application | personnelle | Paramètres de l'action, sans secret |
| `payload_hash` | text | oui | non | aucun | application | interne | Empreinte du contenu |
| `amount` | numeric(18,4) | non | non | aucun | application | interne | Montant positif ou nul |
| `currency` | char(3) | non | non | aucun | application | interne | ISO 4217, présent si `amount` existe |
| `requested_by` | uuid | oui | non | aucun | application | personnelle | Demandeur |
| `approved_by` | uuid | non | non | aucun | application | personnelle | Second acteur, différent du demandeur |
| `approval_status` | text | oui | non | `pending` | application | interne | `pending`, `approved`, `rejected`, `expired`, `executed`, `cancelled` |
| `correlation_id` | text | oui | non | aucun | application | interne | Trace de la requête |
| `expires_at` | timestamptz | oui | non | aucun | application | interne | Fin de validité |
| `executed_at` | timestamptz | non | non | aucun | application | interne | Exécution |
| `execution_ref` | text | non | non | aucun | application | interne | Référence du résultat |
| `created_at` | timestamptz | oui | non | `now()` | base | interne | Date de création |

`approved` et `executed` exigent `approved_by`. `executed` exige aussi la date et la référence. Une seule demande en attente par type, demandeur et contenu. `requested_by` et `approved_by` : `RESTRICT` (historique financier). La base ne contrôle pas l'ordre des statuts ni l'expiration : l'application le fait.

## `audit_log`

Journal en ajout seul.

| Colonne | Type | Obligatoire | Unique | Défaut | Source | Sensibilité | Définition |
|---|---|---|---|---|---|---|---|
| `id` | bigint | oui | PK | séquence | trigger | interne | Ordre de la chaîne |
| `occurred_at` | timestamptz | oui | non | `now()` | base | interne | Date de l'événement |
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
2. Le propriétaire de la table peut désactiver les triggers. L'application doit donc se connecter avec un rôle non propriétaire en production.
3. Un verrou consultatif sérialise les écritures. Une transaction doit écrire l'audit juste avant son `COMMIT`.
4. Une transaction `REPEATABLE READ` ou `SERIALIZABLE` peut échouer sur `uq_audit_log_prev_hash`. Elle doit alors recommencer.
5. Une nouvelle colonne doit être nullable et sans défaut. Sinon les anciens hash ne se vérifient plus.
6. Le hash ne protège pas contre la suppression des dernières lignes. Il faut ancrer le dernier hash hors de la base.

Vérification : `SELECT count(*) FROM audit_log a WHERE a.entry_hash <> audit_entry_hash(a);` puis comparer chaque `prev_hash` au `entry_hash` précédent.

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
