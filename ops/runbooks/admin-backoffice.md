# Runbook : back-office

## Accès et second facteur

1. L'exploitant attribue le rôle puis remet un jeton d'enrôlement (`pnpm auth:mfa-token <e-mail>`).
2. La personne se connecte, saisit le jeton, puis enregistre son application TOTP.
3. Elle conserve les codes de récupération hors du poste.
4. Perte du second facteur et des codes : « Fermer les sessions » sur la fiche client, puis nouvel enrôlement.

Une action sensible demande un second facteur récent. L'écran propose alors de saisir un code.

## Commande

1. Ouvrez « Commandes », cherchez le numéro.
2. Vérifiez le paiement avant toute confirmation.
3. Confirmez, puis ouvrez « Expéditions ».
4. Un refus d'expédition nomme le dossier manquant (code SH, poids, quantités, documents). Corrigez la donnée, ne contournez pas le refus.

## Inventaire

1. Ouvrez « Stock », puis lancez un comptage pour un entrepôt.
2. Saisissez les quantités comptées, puis clôturez.
3. La clôture garde l'écart. Le stock ne change que par un mouvement motivé.

## Litige

1. Ouvrez « Support », prenez le ticket en charge.
2. Répondez. Une note interne reste invisible à l'acheteur.
3. Un remboursement se demande depuis le ticket. La finance décide.
4. Personne ne traite sa propre commande.

## Alerte de conformité

1. Ouvrez « Alertes » et prenez l'alerte en charge.
2. Une règle expirée ne s'applique plus : le prix d'importation devient « sur devis ».
3. Demandez la nouvelle version de la règle. Une seconde personne l'approuve.

## Panne

| Symptôme                                      | Action                                                                                              |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| E-mails en échec                              | « Commandes » : relancez les envois écartés après réparation du prestataire.                        |
| Prestataire de paiement indisponible          | Ne marquez aucune commande payée à la main. Attendez les webhooks, puis contrôlez le rapprochement. |
| Back-office indisponible                      | Vérifiez l'état de l'API, puis de la base. Aucune écriture directe en base.                         |
| Chaîne du journal rompue (`AuditChainBroken`) | Incident de sécurité : figez les déploiements et prévenez le responsable.                           |

## Qui décide

Commandes : `order_manager`. Stock et expéditions : `logistics_operator`. Argent : `finance_manager`, à deux.
Règles douanières : `compliance_manager`, à deux. Rôles : `super_admin`.
Les noms et les numéros d'astreinte restent à fournir par le propriétaire.
