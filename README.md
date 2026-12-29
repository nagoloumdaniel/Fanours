# Fanours

Plateforme e-commerce **B2B / B2C** pour une boutique basée en Chine qui vend principalement **en gros à une clientèle internationale**, avec vente au détail activable selon le produit.

> **Statut : en cours. Phase 1 (fondations) : design system, API d'authentification et premières pages web.**
> Aucune démo en ligne pour l'instant : le site se lance en local.

## Objectif

Permettre à des acheteurs professionnels et particuliers de découvrir des produits, comparer les prix selon les volumes, acheter des lots, demander des devis pour les grosses commandes, et suivre leurs commandes. L'expérience vise la confiance : prix lisibles, MOQ (minimum de commande) explicite, stock, délais, frais et taxes estimés avant paiement.

## Fonctionnalités prévues (d'après le cahier des charges)

Ces éléments sont **planifiés, pas implémentés** :

- Catalogue public, prix dégressifs par paliers, MOQ, demandes de devis, tarifs spécifiques par client
- Comptes individuels et entreprises, vérification professionnelle, MFA/2FA
- Panier, checkout, paiement (bac à sable en local ; Stripe écrit, pas encore essayé avec un compte), remboursements, commandes
- Expéditions, suivi, documents douaniers, estimation des taxes et droits d'import (règles versionnées, présentées comme estimations)
- Factures et documents commerciaux localisés, notifications e-mail
- Trois langues (français, anglais, chinois simplifié) et plusieurs devises
- Dashboards client et administrateur, journal d'audit
- Thème clair / sombre, accessibilité WCAG 2.2 AA, SEO, PWA installable

Hors périmètre initial : application native iOS/Android, marketplace multi-vendeurs, stockage de numéros de carte.

## Stack cible

| Couche | Choix prévu |
|---|---|
| Front | Next.js (App Router), TypeScript strict, Tailwind CSS, tokens CSS |
| Back | TypeScript, monolithe modulaire |
| Données | PostgreSQL, Drizzle |
| Cache / files | Redis (BullMQ) |
| Fichiers | Stockage compatible S3 + CDN |
| Paiement | Interface `PaymentProvider`, implémentation Stripe |
| Tests | Vitest, Testing Library, Playwright |
| Déploiement | Conteneurs (Cloud Run / ECS) |

## Lancement

Prérequis : Node.js 24, pnpm 11, Docker démarré, un fichier `.env` rempli d'après `.env.example` (`APP_ENV=local`, bases sur `localhost`).

```bash
pnpm install
pnpm dev:local
```

La commande crée les conteneurs PostgreSQL et Redis, applique les migrations, puis lance l'API (port 4000) et le site (http://localhost:3000). Aucun e-mail n'est envoyé : ils sont écrits dans `.local/mail/`.

Antivirus facultatif : ajoutez `CLAMAV_HOST=127.0.0.1` dans `.env`. La commande lance alors un conteneur ClamAV (environ 3 Gio de mémoire). Sans cette ligne, les dépôts ne sont pas analysés.

## Compte d'équipe local

L'espace d'équipe (`/fr/admin`) demande un rôle et un second facteur. En local :

1. Lancez `pnpm dev:local`.
2. Créez un compte sur http://localhost:3000/fr/register, puis ouvrez le lien écrit dans `.local/mail/`.
3. Lancez `pnpm admin:local <adresse> compliance_manager order_manager logistics_operator`.
4. Connectez-vous. Saisissez le jeton affiché sur la page de second facteur, puis enregistrez la clé dans une application TOTP.
5. Ouvrez http://localhost:3000/fr/admin.

Les actions à deux personnes demandent un second compte. Refaites les étapes 2 à 4 avec `pnpm admin:local <autre adresse> compliance_manager`. Ces deux commandes refusent toute base distante.

Jeton d'enrôlement d'un compte à rôle :

```bash
pnpm auth:mfa-token <adresse>
```

Tests de bout en bout (bases jetables, port 3000 libre) : `pnpm test:e2e`.

### Design system

`pnpm --filter @fanours/ui storybook` ouvre les composants sur http://localhost:6006, en clair et en sombre.
Les couleurs, rayons et ombres se modifient seulement dans `packages/ui/src/styles/tokens.css`.

## Contenu du dépôt

Sur la branche `main`, le dépôt ne contient que ce README. Les documents de pilotage sont dans la PR ouverte [#1](https://github.com/nagoloumdaniel/Fanours/pull/1) (branche `feat/roadmap-and-project-instructions`) :

```
Cahier_des_charges_Fanours.md   Spécification fonctionnelle, technique et UX/UI (source de vérité)
ROADMAP.md                      Roadmap en 7 phases (0 à 6)
CLAUDE.md                       Instructions et conventions du projet
docs/roadmap/sections/          Détail par thème (architecture, design, SEO, sécurité, qualité, infra, git)
docs/superpowers/plans/         Plans d'exécution par phase
```

## Avancement

| Phase | Objectif | État |
|---|---|---|
| 0 | Cadrage et conformité | Plan rédigé, non exécuté |
| 1 | Fondations et design system | Réalisée en local, voir `docs/phase-1/gate-1.md` |
| 2 | Catalogue et commerce | En cours, paiement en bac à sable |
| 3 | B2B, logistique et douane | Non démarrée |
| 4 | Dashboards et opérations | Non démarrée |
| 5 | Assurance qualité et lancement | Non démarrée |
| 6 | Améliorations post-lancement | Non démarrée |

## Exploitation

- L'API expose `/healthz` (vivacité) et `/readyz` (PostgreSQL et Redis). `/v1/metrics` n'existe qu'en `local` et `test`.
- Le site pose une CSP avec un nonce par requête ; les pages sont donc rendues à la demande.
- PWA : icônes dérivées du logo provisoire par `node scripts/pwa-icons.mjs`.
- Images : `docker build --target web|api|worker .` (variable de build `API_URL` pour le site).
- CI (`.github/workflows/ci.yml`) : format, lint, typecheck, tests, build, E2E, audit des dépendances, images et scan de secrets. Aucun déploiement.
- Contrôle d'une base restaurée : `psql -v ON_ERROR_STOP=1 -f ops/backup/assertions.sql`.

## Licence

Aucune licence n'a été choisie à ce jour : **tous droits réservés par défaut**. Le code source étant public mais sans licence, il ne peut être réutilisé sans autorisation de l'auteur.
