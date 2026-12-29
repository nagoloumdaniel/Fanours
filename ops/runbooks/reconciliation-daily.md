# Runbook : rapprochement quotidien

Le worker rapproche la veille (jour UTC) toutes les heures. Relancer ne duplique rien.
Le bouton « Lancer le rapprochement » de l'écran « Finance » fait la même chose à la demande.

Avec Stripe, le rapprochement lit aussi les événements de Stripe : voir « Stripe » dans `mise-en-production.md`.

## Chaque jour

1. Ouvrez « Finance ».
2. Lisez les écarts ouverts.
3. Qualifiez chaque écart : doublon, frais du prestataire, remise absente, paiement non reçu.
4. Comparez avec le relevé du prestataire.
5. Choisissez « Examiner », « Accepter l’écart » ou « Marquer résolu », avec une note factuelle.
6. Une seconde personne approuve une acceptation ou une résolution.

L'écart reste visible après la décision. Le rapprochement ne corrige jamais un montant.

## Remboursement en double

Attention : vérifiez la somme déjà remboursée chez le prestataire avant toute action.

1. Ouvrez la commande et lisez les remboursements.
2. Comparez avec le prestataire.
3. Ne créez aucun remboursement tant que les deux listes diffèrent.

## Escalade

Un écart sans explication après 2 jours ouvrés passe au responsable finance.
Le seuil de montant qui impose une escalade immédiate reste à fixer par le propriétaire.
