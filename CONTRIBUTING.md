# Contributing — Fanours

## Prérequis

- Node.js 24
- pnpm 11 (version exacte : champ `packageManager` de `package.json`)
- gitleaks (facultatif en local, pour le scan de secrets avant commit)

## Installation

```bash
pnpm install
```

`.env.example` liste les noms des variables d'environnement. Le fichier `.env` reste local.

## Branches

`feat|fix|refactor|test|docs|chore/<slug>`. Jamais de commit sur `main`.

## Commits

Conventional Commits 1.0. Les scopes autorisés sont dans `commitlint.config.mjs`.

## Vérifications avant push

```bash
pnpm build
pnpm typecheck
pnpm lint
pnpm test
pnpm test:e2e
pnpm format:check
```

## PR

Une PR par tranche de travail, description en français, preuves (sortie de tests, captures).
Jamais de merge sans accord explicite du mainteneur.
