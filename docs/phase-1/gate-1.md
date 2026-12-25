# Gate 1 : socle

Date des preuves : 2026-12-25, sur le poste local. La CI n'a pas encore tourné : rien n'est poussé.

| # | Question | Réponse | Preuve |
|---|---|---|---|
| 1 | CI verte de bout en bout sur une PR ? | Non vérifié | `.github/workflows/ci.yml` écrit, aucune PR |
| 2 | Typecheck strict sans erreur, build de production ? | Oui | `pnpm typecheck`, `pnpm build`, trois cibles `docker build` |
| 3 | Inscription, connexion, pages publiques en 3 langues et 2 thèmes ? | Oui | `auth.spec.ts`, `screens.spec.ts`, `pages.spec.ts` |
| 4 | Admin avec MFA, refusé sans permission ? | Oui | `auth.spec.ts`, `gate.spec.ts`, tests `rbac` et `mfa` de l'API |
| 5 | Aucun secret commité ? | Oui en local | gitleaks sur l'historique, faux positifs listés dans `.gitleaks.toml` |
| 6 | robots.txt et sitemaps en place ? | Oui | `gate.spec.ts`, `seo.test.ts` |
| 7 | Axe-core sans violation sur les écrans ? | Oui sous Chromium | `screens.spec.ts` |
| 8 | Journal d'audit : connexion, échec MFA, refus RBAC ? | Oui | `gate.spec.ts`, `mfa.test.ts`, `ops/backup/assertions.sql` |

Résultats : 690 tests (Vitest), 26 parcours E2E (Playwright, Chromium), `pnpm audit` sans alerte.

Passage : les questions 1, 3 et 4 doivent valoir « oui ». La question 1 reste ouverte.

## Écarts au plan

- Sitemaps sur un seul niveau : le protocole interdit un index d'index.
- robots.txt généré d'après les routes réelles. Pas de groupe par robot : il annulerait les exclusions.
- `x-default` en français, la langue par défaut.
- L'identifiant de corrélation du client n'est pas repris : il figure dans le journal d'audit.
- CSP : les attributs `style` restent permis. Aucun script en ligne sans nonce.
- Toutes les pages sont rendues à la demande, à cause du nonce.
- Pas de job de déploiement, de CodeQL, de SBOM, de runbooks ni de règles d'alerte.
- Pas de paquet `e2e` à part : les specs restent dans `apps/web/e2e`.

## À faire par une personne

- [ ] Clavier et lecteur d'écran sur l'accueil, la connexion et la 404.
- [ ] Firefox, WebKit et téléphone réel (dont l'installation de la PWA).
- [ ] Relecture juridique des pages légales.
- [ ] Protection de `main` et vérifications obligatoires sur GitHub.
