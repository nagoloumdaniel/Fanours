-- Vue globale (cahier §16.2) : droit de lecture des indicateurs.
SET lock_timeout = '3s';
SET statement_timeout = '30s';

ALTER TABLE permission DROP CONSTRAINT ck_permission_resource; -- migrate:contract
ALTER TABLE permission ADD CONSTRAINT ck_permission_resource CHECK (resource IN (
  'order', 'order_confidential', 'product', 'price_tier', 'export', 'export_financial',
  'refund', 'admin_role', 'audit_log', 'customs_rule', 'country',
  'business_document', 'business_account', 'customs_document', 'stock',
  'content_page', 'support_ticket', 'analytics'
));
