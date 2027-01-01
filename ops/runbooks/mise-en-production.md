# Runbook : brancher Neon, Resend, Cloudflare R2, ClamAV et Stripe

Adresse provisoire : `https://fanours.nagoloum.dev`. Aucune valeur secrète ici ni dans Git.

Limites à connaître : aucun transporteur réel n'est branché. Stripe n'a jamais été essayé avec un vrai compte (voir « Stripe »).

## Hébergement et déploiement

| Élément  | Où                      | Nom                                                          |
| -------- | ----------------------- | ------------------------------------------------------------ |
| Site     | Vercel, région `fra1`   | projet `fanours` (racine `apps/web`)                         |
| API      | Railway, UE (Amsterdam) | service `api`, `SERVICE=api`, port 4000                      |
| Worker   | Railway                 | service `worker`, `SERVICE=worker`                           |
| Redis    | Railway                 | service `Redis`, référence `${{Redis.REDIS_URL}}?family=0`   |
| Base     | Neon, Francfort         | projet `fanours`                                             |
| Fichiers | Cloudflare R2           | `fanours-public`, `fanours-private`, jeton `fanours-prod-r2` |

Variables propres au site (Vercel) : `API_URL`, `API_PROXY_SECRET`, `WEB_SERVER_KEY`, `APP_BASE_URL`, `TRUST_PROXY_HOPS=1`, `SITE_NOINDEX`.

- `API_PROXY_SECRET` a la même valeur sur le site et sur l'API. Sans lui, l'API répond 403.
- Pour le changer : posez la nouvelle valeur sur Vercel et sur Railway, puis redéployez les deux.
- `SITE_NOINDEX=true` garde le site hors des moteurs de recherche. Videz-la le jour de l'ouverture.
- `apps/web/vercel.json` porte `skipMiddlewareRequestBody`. Sans lui, Vercel refuse tout envoi de plus de 4,5 Mo.

Déployer depuis une branche `main` propre :

1. Appliquez les migrations : `pnpm db:migrate` avec `DATABASE_MIGRATION_URL` et `APP_ENV=production`.
2. Déployez l'API : `railway up --service api --detach`.
3. Déployez le worker : `railway up --service worker --detach`.
4. Déployez le site : `vercel deploy --prod`.
5. Vérifiez : `/fr` répond 200, `/api/healthz` répond 200, un appel direct à l'API répond 403.

## Variables

Les mêmes pour l'API et le worker. Elles vont dans le gestionnaire de secrets de l'hébergeur.

| Variable                  | Valeur en production                                                   |
| ------------------------- | ---------------------------------------------------------------------- |
| `APP_ENV`                 | `production`                                                           |
| `APP_BASE_URL`            | `https://fanours.nagoloum.dev`                                         |
| `CORS_ORIGINS`            | `https://fanours.nagoloum.dev`                                         |
| `DATABASE_URL`            | Adresse Neon **avec** `-pooler`, compte `fanours_api`                  |
| `DATABASE_MIGRATION_URL`  | Adresse Neon **sans** `-pooler`, propriétaire. Poste de migration seul |
| `EMAIL_PROVIDER`          | `resend`                                                               |
| `EMAIL_API_KEY`           | Clé Resend, droit d'envoi seul, limitée au domaine                     |
| `EMAIL_FROM`              | `Fanours <adresse@domaine-verifie>`                                    |
| `S3_ENDPOINT`             | Adresse S3 du compte R2 (voir plus bas)                                |
| `S3_REGION`               | `auto`                                                                 |
| `S3_BUCKET_PUBLIC`        | Bucket des images produit                                              |
| `S3_BUCKET_PRIVATE`       | Bucket des documents. Différent du précédent                           |
| `S3_ACCESS_KEY_ID`        | Jeton R2                                                               |
| `S3_SECRET_ACCESS_KEY`    | Jeton R2                                                               |
| `CLAMAV_HOST`             | Hôte privé de `clamd`. Voir « Antivirus (ClamAV) »                     |
| `CLAMAV_PORT`             | `3310`                                                                 |
| `ALLOW_UNSCANNED_UPLOADS` | Vide. Voir « Antivirus (ClamAV) »                                      |
| `CDN_BASE_URL`            | `https://fanours.nagoloum.dev` (exigée, non lue aujourd'hui)           |

La configuration exige aussi les autres variables de `.env.example` : voir `packages/config/src/env-schema.ts`.

L'API et le worker refusent de démarrer en staging et production si `EMAIL_PROVIDER` n'est pas `resend`, si `EMAIL_FROM` manque, si les deux buckets sont identiques ou si `S3_ENDPOINT` n'est pas en HTTPS.

## Antivirus (ClamAV)

L'API envoie chaque dépôt à `clamd` (commande `INSTREAM`) avant de le stocker : justificatifs, documents d'expédition, images du catalogue et fichier d'import CSV.

| Situation                                    | Résultat                                      |
| -------------------------------------------- | --------------------------------------------- |
| Fichier sain                                 | Accepté, noté `clean`                         |
| Fichier infecté                              | `422 file_infected`, rien n'est stocké        |
| Antivirus en panne, en erreur ou lent (30 s) | `502 upstream_unavailable`, rien n'est stocké |
| `CLAMAV_HOST` vide, justificatifs            | Refusés en staging et production (502)        |
| `CLAMAV_HOST` vide, images et CSV            | Acceptés sans analyse                         |

Un fichier infecté laisse une entrée `upload.infected` dans le journal d'audit : compte, nature du dépôt, empreinte SHA-256, nom de la menace, taille. Jamais le contenu ni le nom du fichier.

### Mise en place

1. Lancez l'image officielle `clamav/clamav:1.4` à côté de l'API, avec `CLAMD_CONF_AlertExceedsMax=yes`. Sans ce réglage, `clamd` déclare sain un fichier analysé en partie seulement.
2. Montez un volume persistant sur `/var/lib/clamav` (bases de signatures).
3. Laissez une sortie réseau vers les miroirs ClamAV : `freshclam` met les bases à jour.
4. Utilisez `clamdcheck.sh` comme sonde. Comptez plusieurs minutes avant le premier succès.
5. Posez `CLAMAV_HOST` et `CLAMAV_PORT` (3310) sur l'API.
6. Déposez un fichier sain en justificatif, puis le fichier de test EICAR en import CSV. Attendu : accepté, puis refusé.

Attention : `clamd` n'a ni mot de passe ni chiffrement. Le port 3310 reste sur un réseau privé, jamais exposé à internet.

Alerte à poser : événement `scan.failed` dans les logs de l'API. Tant qu'il apparaît, les dépôts sont refusés.

### Mémoire et coût

La documentation ClamAV demande 3 Gio de RAM au minimum, 4 Gio de préférence. Le rechargement quotidien des bases double brièvement la mémoire (environ 2,4 Gio). Essai local au repos : environ 1 Gio.

`ConcurrentDatabaseReload no` réduit ce pic. En contrepartie, les analyses attendent pendant le rechargement, et des dépôts peuvent échouer.

**Coût d'hébergement non vérifié.** Aucun tarif n'a été consulté. Prévoyez une instance permanente d'au moins 4 Gio, et comparez les prix avant de choisir.

### Sans antivirus (risque à accepter)

`ALLOW_UNSCANNED_UPLOADS=true` accepte les justificatifs sans analyse quand `CLAMAV_HOST` est vide. Vous acceptez alors qu'un fichier piégé soit stocké puis ouvert par l'équipe. Décidez-le par écrit. La variable n'a aucun effet quand un antivirus est configuré.

### Limites

- Un antivirus ne détecte que les menaces connues de ses bases. Un PDF chiffré n'est pas ouvert par la configuration par défaut.
- Les fichiers déposés avant le branchement restent `not_scanned`. Ils ne sont pas réanalysés.
- Les reçus et avoirs produits par l'application ne sont pas concernés.

## Stripe

Le code a été écrit d'après la documentation de Stripe, version d'API `2026-12-16.endive`. **Rien n'a été essayé contre Stripe.** Les tests utilisent un faux serveur et des signatures calculées localement.

La carte est saisie sur la page hébergée par Stripe. L'application ne voit aucune donnée de carte et ne demande aucune clé publique.

### Variables (API **et** worker)

| Variable                 | Valeur                                                        |
| ------------------------ | ------------------------------------------------------------- |
| `PAYMENT_PROVIDER`       | `stripe`                                                      |
| `PAYMENT_API_KEY`        | Clé secrète (`sk_test_…`) ou restreinte (`rk_test_…`)         |
| `PAYMENT_WEBHOOK_SECRET` | Secret de signature de l'endpoint créé ci-dessous (`whsec_…`) |

Les valeurs vont dans le gestionnaire de secrets de l'hébergeur, ou dans `.env` sur un poste. Jamais dans Git.

- Une clé `sk_live_` ou `rk_live_` est refusée au démarrage hors production.
- En staging et production, l'API et le worker refusent de démarrer si la clé ou le secret n'a pas la forme attendue.
- En local, une configuration incomplète laisse le paiement « indisponible ».
- Un message de test reçu avec une clé de production est refusé (401), et l'inverse aussi.

Attention : une clé de test en production accepte les cartes de test. La commande passe « payée » sans argent.

L'API et le worker refusent donc une clé `sk_test_` ou `rk_test_` en production. Pour essayer le paiement avant l'ouverture au public :

1. Définissez `ALLOW_TEST_PAYMENT_KEY=true` sur l'API et le worker.
2. Testez le paiement.
3. Avant l'ouverture au public, videz `ALLOW_TEST_PAYMENT_KEY` et utilisez la clé `sk_live_`.

### Mise en place

1. Créez un compte Stripe réservé à Fanours. Restez en mode test.
2. Copiez la clé secrète. Une clé restreinte doit pouvoir écrire les sessions Checkout et les remboursements, et lire les événements.
3. Créez un endpoint webhook : `https://fanours.nagoloum.dev/api/v1/webhooks/payment`.
4. Choisissez la version d'API `2026-12-16.endive` pour cet endpoint.
5. Abonnez ces 7 événements :
   - `checkout.session.completed`
   - `checkout.session.async_payment_succeeded`
   - `checkout.session.async_payment_failed`
   - `checkout.session.expired`
   - `refund.created`
   - `refund.updated`
   - `refund.failed`
6. Copiez le secret de signature de l'endpoint dans `PAYMENT_WEBHOOK_SECRET`.
7. Payez une commande avec la carte de test `4242 4242 4242 4242`. Attendu : la commande passe « payée » et le reçu porte « DOCUMENT D'ESSAI ».
8. Remboursez une partie de la commande (deux personnes). Attendu : « partiellement remboursée ».
9. Lancez le rapprochement du jour. Attendu : aucun écart.

Sur un poste : `stripe listen --forward-to localhost:4000/v1/webhooks/payment` affiche le secret à utiliser.

### Devises

Acceptées : EUR, USD, CNY, JPY, XAF, XOF. JPY, XAF et XOF sont envoyés sans décimale. Toute autre devise répond `currency_unsupported`, sans conversion. La conversion automatique de Stripe (Adaptive Pricing) est coupée sur chaque page.

Stripe impose un montant minimal (par exemple 0,50 EUR ou 50 JPY). En dessous, le paiement répond « indisponible ». La disponibilité de chaque devise dépend du pays du compte : vérifiez XAF et XOF sur votre compte.

### Exploitation

- Faites les remboursements dans Fanours, jamais dans le tableau de bord Stripe. Un remboursement fait dans Stripe n'apparaît que dans le rapprochement (`missing_internal`).
- Le rapprochement lit les événements de Stripe, gardés 30 jours. Un message perdu y apparaît en `missing_internal`. Renvoyez alors l'événement depuis le tableau de bord Stripe.
- Un remboursement resté « en attente » se renvoie sans risque de doublon.
- L'application ferme la page de Stripe à l'annulation d'une commande, à son échéance et avant un nouvel essai.
- Si la page est déjà payée, aucun nouvel essai ne s'ouvre. La commande attend le message de Stripe.
- Si Stripe est en panne, l'annulation réussit quand même. La page reste ouverte 31 minutes après l'échéance au plus. Un paiement fait ensuite est signalé (`payment.anomaly`) : remboursez-le.
- Commande encaissée deux fois : la demande de remboursement exige `paymentId`. La fiche de la commande (API d'équipe) liste les paiements et leurs identifiants.
- Remboursement annulé par Stripe après sa confirmation (`refund.failed`) : la commande repasse « à rembourser » ou « partiellement remboursée ». Refaites le remboursement.
- Attention : l'avoir déjà émis reste dans le compte du client. Demandez à la comptabilité comment l'annuler avant de rembourser de nouveau.
- Alertes à poser dans les logs : `payment.anomaly`, `payment.page_left_open`, puis `request.failed` et `job.failed` avec une erreur `StripeRequestFailed_…`.
- Panne de Stripe : le paiement répond « indisponible » et le rapprochement du worker échoue puis reprend.

Non gérés : les litiges (chargebacks) se traitent dans le tableau de bord Stripe. Les frais de Stripe et les virements bancaires ne sont pas rapprochés.

## Neon

1. Créez le projet dans la région de l'hébergeur de l'API.
2. Copiez les deux adresses : directe (sans `-pooler`) et mutualisée (avec `-pooler`). Gardez `sslmode=require`.
3. Depuis un poste sûr, avec `DATABASE_MIGRATION_URL` sur l'adresse **directe** du propriétaire : `pnpm db:migrate`.
4. Avec la même variable et sans `APP_ENV=local` : `pnpm --filter @fanours/db seed` (rôles et droits).
5. Créez le compte applicatif **par SQL**, avec le propriétaire. Attention : un rôle créé dans la console Neon rejoint `neon_superuser` et contourne les droits.

Attention : n'écrivez jamais le mot de passe dans une commande, il resterait dans l'historique. Générez-le dans un gestionnaire de mots de passe. Dans Git Bash, avec `psql` 15 ou plus récent :

```bash
read -rs -p 'Mot de passe de fanours_api : ' FANOURS_MDP && export FANOURS_MDP
psql "$DATABASE_MIGRATION_URL" -v ON_ERROR_STOP=1 <<'SQL'
\getenv mdp FANOURS_MDP
CREATE ROLE fanours_api LOGIN PASSWORD :'mdp';
GRANT fanours_app TO fanours_api;
ALTER ROLE fanours_api SET statement_timeout = '10s';
SQL
unset FANOURS_MDP
```

La saisie reste masquée. `\password` ne convient pas : il envoie un mot de passe haché, que Neon refuse.

`fanours_app` est créé par la migration 0005, sans connexion possible. `fanours_api` en est membre.

6. Mettez l'adresse mutualisée de `fanours_api` dans `DATABASE_URL`.
7. Vérifiez, connecté par `DATABASE_URL` :
   - `SHOW statement_timeout;` répond `10s`.
   - `CREATE TABLE essai(i int);` échoue.
   - `SELECT pg_has_role(current_user, 'neon_superuser', 'member');` répond `f`.

En staging et production, l'API et le worker refusent de démarrer si `statement_timeout` vaut 0.

Pourquoi le `ALTER ROLE` : le pooler de Neon refuse `statement_timeout` au démarrage d'une connexion. L'application ne l'envoie donc pas à une adresse `-pooler`.

Vérifié sur un PostgreSQL 16 local avec un propriétaire sans superutilisateur et `CREATEROLE` : migrations, seed et compte applicatif. **Non vérifié sur Neon** : extensions, pooler, réglage du rôle à travers le pooler.

## Resend

1. Ajoutez le domaine `fanours.nagoloum.dev` dans Resend. Choisissez la région la plus proche des clients.
2. Ouvrez l'onglet « Records » du domaine. Recopiez chaque valeur telle quelle. Ne les inventez pas.
3. Dans Vercel, zone `nagoloum.dev`, créez les enregistrements. Retirez `.nagoloum.dev` de chaque nom.

| Usage        | Type | Nom attendu dans Vercel     | Valeur                    |
| ------------ | ---- | --------------------------- | ------------------------- |
| DKIM         | TXT  | `resend._domainkey.fanours` | Tableau de bord Resend    |
| SPF (retour) | MX   | `send.fanours`              | Idem, priorité comprise   |
| SPF          | TXT  | `send.fanours`              | Tableau de bord Resend    |
| DMARC        | TXT  | `_dmarc.fanours`            | `v=DMARC1; p=none;` + rua |

Si Resend affiche un autre nom ou un autre type, suivez Resend. DMARC est votre politique, pas une valeur de Resend : ajoutez `rua=mailto:` avec une boîte que vous lisez. Passez à `quarantine` puis `reject` quand les rapports sont propres.

4. Lancez la vérification dans Resend, puis attendez le statut « Verified ».
5. Créez une clé avec le droit d'envoi seul. Désactivez le suivi des clics et des ouvertures : les liens portent des jetons.
6. Envoyez un essai : « mot de passe oublié » avec votre compte.

Reprises :

- E-mails de commande et de compte mis en file : 5 essais espacés, puis `dead`, à relancer depuis « Commandes ». La clé d'idempotence évite un doublon pendant 24 h.
- Débit dépassé (429) : le message attend 1 minute sans perdre d'essai. Un quota épuisé le laisse en `failed` jusqu'au retour du quota.
- E-mails d'authentification (vérification, mot de passe, alerte MFA) : 3 essais immédiats en mémoire. Un arrêt du processus les perd. La personne redemande le message.
- Journal : `mail.failed` (API et worker), champ `error` = `EmailSendFailed_<statut>` ou `EmailSendFailed_network`. La colonne `last_error` de la file porte le même nom. Ni adresse ni contenu.

Non suivis : rebonds et plaintes (aucun webhook Resend).

## Cloudflare R2

1. Créez deux buckets, par exemple `fanours-public` et `fanours-private`. La juridiction (UE ou autre) se choisit à la création et ne change plus.
2. Laissez les **deux** buckets sans accès public : pas de domaine personnalisé, pas d'adresse `r2.dev`. L'API sert elle-même les images (`/v1/media/…`).
3. Aucune règle CORS : le navigateur ne parle jamais à R2.
4. Créez un jeton R2 « Object Read & Write », limité à ces deux buckets.
5. `S3_ENDPOINT` : `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`. Juridiction UE : `https://<ACCOUNT_ID>.eu.r2.cloudflarestorage.com`.
6. Essai : envoyez une image au catalogue et un justificatif professionnel, puis relisez-les.

Contenu du bucket privé :

| Préfixe     | Contenu                    | Chiffré par l'application |
| ----------- | -------------------------- | ------------------------- |
| `business/` | Justificatifs d'identité   | Oui                       |
| `orders/`   | Justificatifs d'envoi      | Oui                       |
| `invoices/` | Reçus et avoirs (acheteur) | Non (chiffrement R2 seul) |

Attention : la clé des justificatifs dérive de `MFA_ENCRYPTION_KEY`. La perdre ou la changer les rend illisibles.

Les fichiers locaux d'un poste de développement ne sont pas transférés.

Pannes : l'API répond 502 et journalise `storage.failed` (opération et statut). `storage.orphan` signale un justificatif supprimé en base mais pas dans R2 : effacez l'objet à la main.
