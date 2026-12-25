-- Code HS validé, restrictions, poids et catégorie d'un produit en vente : deux personnes.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

-- La contrainte de 0016 est élargie : aucune valeur existante n'est retirée.
ALTER TABLE admin_action_approval DROP CONSTRAINT ck_approval_kind; -- migrate:contract
ALTER TABLE admin_action_approval ADD CONSTRAINT ck_approval_kind CHECK (kind IN (
  'refund', 'financial_export', 'price_tier_change', 'role_change',
  'country_suspension', 'trade_rule_change', 'product_compliance_change'
));
