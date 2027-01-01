# Fanours

Boutique en ligne de gros et de détail pour un vendeur basé en Chine, en français, en anglais et en chinois simplifié.

**Site :** https://fanours.nagoloum.dev

> **État : en préparation.** Le site est en ligne mais pas ouvert à la vente. Le catalogue est vide, les textes légaux ne sont pas finalisés, aucun prestataire de paiement ni transporteur réel n'est branché, et les pages ne sont pas indexées.

## Ce que fait l'application

- Catalogue public avec minimum de commande, prix par paliers et tarifs négociés par client.
- Comptes particuliers et professionnels, second facteur TOTP, vérification des justificatifs.
- Panier, commande, devis, frais d'import estimés à partir de règles versionnées.
- Paiement par Stripe (page hébergée), remboursements à deux personnes, reçus et avoirs PDF.
- Expéditions, suivi, documents d'export, retours et litiges.
- Espace d'équipe avec rôles, double contrôle et journal d'audit.
- Thème clair et sombre, PWA installable.

Hors périmètre : application mobile native, place de marché multi-vendeurs, stockage de numéros de carte.

## Stack

| Couche | Choix |
|---|---|
| Site | Next.js (App Router), TypeScript strict, Tailwind CSS, tokens CSS |
| API | NestJS, monolithe modulaire, Zod |
| Tâches de fond | Worker Node.js |
| Données | PostgreSQL, Drizzle |
| Files et limites d'appels | Redis |
| Fichiers | Stockage compatible S3 |
| Tests | Vitest, Testing Library, Playwright |

## Lancer en local

Prérequis : Node.js 24, pnpm 11, Docker démarré, un fichier `.env` rempli d'après `.env.example` (`APP_ENV=local`, bases sur `localhost`).

```bash
pnpm install
pnpm dev:local
```

La commande crée les conteneurs PostgreSQL et Redis, applique les migrations, puis lance l'API (port 4000), le worker et le site (http://localhost:3000). Aucun e-mail n'est envoyé : ils sont écrits dans `.local/mail/`.

Antivirus facultatif : ajoutez `CLAMAV_HOST=127.0.0.1` dans `.env`. La commande lance alors un conteneur ClamAV, qui demande environ 3 Gio de mémoire.

### Compte d'équipe local

L'espace d'équipe (`/fr/admin`) demande un rôle et un second facteur.

1. Créez un compte sur http://localhost:3000/fr/register, puis ouvrez le lien écrit dans `.local/mail/`.
2. Lancez `pnpm admin:local <adresse> compliance_manager order_manager logistics_operator`.
3. Connectez-vous, saisissez le jeton affiché, puis enregistrez la clé dans une application TOTP.

Les actions à deux personnes demandent un second compte. Ces commandes refusent toute base distante.

## Vérifier

```bash
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test          # Docker requis
pnpm test:e2e      # bases jetables, ports 3000 et 4010 libres
pnpm build
```

`pnpm --filter @fanours/ui storybook` montre les composants en clair et en sombre. Les couleurs, rayons et ombres se modifient dans `packages/ui/src/styles/tokens.css`.

## Organisation du dépôt

```
apps/web        site public, espace client et espace d'équipe
apps/api        API
apps/worker     tâches de fond
packages/       base de données, règles métier, conformité, paiement, e-mail,
                traductions et composants partagés
ops/            runbooks, sauvegardes, budgets de performance
docs/db/        dictionnaire de données
scripts/        pile locale et pile de tests
```

## Mise en production

| Élément | Hébergement |
|---|---|
| Site | Vercel (`apps/web`) |
| API, worker, Redis | Railway (même `Dockerfile`, variable `SERVICE=api` ou `worker`) |
| Base de données | Neon, région de Francfort |
| Fichiers | Cloudflare R2, deux buckets privés |

Le navigateur ne parle qu'au site. Le middleware relaie `/api/*` vers l'API avec un secret partagé (`API_PROXY_SECRET`) et l'adresse du visiteur. L'API refuse tout appel direct, sauf la sonde `/healthz`.

Étapes détaillées et variables : `ops/runbooks/mise-en-production.md`.

## Licence

Aucune licence n'a été choisie : tous droits réservés. Le code ne peut pas être réutilisé sans l'autorisation de l'auteur.
