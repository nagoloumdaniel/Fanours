export const ROLES = [
  'super_admin',
  'catalog_manager',
  'order_manager',
  'logistics_operator',
  'finance_manager',
  'support_agent',
  'compliance_manager',
  'marketing_manager',
  'analyst_readonly',
] as const;

export type Role = (typeof ROLES)[number];

export const RESOURCES = [
  'order',
  'product',
  'price_tier',
  'export',
  'export_financial',
  'refund',
  'admin_role',
  'audit_log',
  'customs_rule',
  'country',
  'business_document',
  'business_account',
  'customs_document',
] as const;

export type Resource = (typeof RESOURCES)[number];

export const ACTIONS = [
  'read',
  'create',
  'update',
  'delete',
  'export',
  'approve',
  'refund',
  'manage_roles',
] as const;

export type Action = (typeof ACTIONS)[number];

export type PermissionTable = {
  readonly [R in Role]?: { readonly [Res in Resource]?: readonly Action[] };
};

export const PERMISSIONS: PermissionTable = {
  super_admin: {
    order: ['read', 'create', 'update', 'delete', 'export'],
    product: ['read', 'create', 'update', 'delete', 'export'],
    price_tier: ['read', 'create', 'update', 'delete', 'export', 'approve'],
    export: ['read', 'export'],
    export_financial: ['read', 'export', 'approve'],
    refund: ['read', 'create', 'refund', 'approve'],
    admin_role: ['read', 'update', 'manage_roles'],
    audit_log: ['read', 'export'],
    customs_rule: ['read', 'create', 'update', 'delete', 'approve'],
    country: ['read', 'update'],
    business_document: ['read', 'create', 'update', 'delete'],
    business_account: ['read', 'create', 'update', 'delete'],
    customs_document: ['read', 'create', 'update', 'delete'],
  },
  catalog_manager: {
    product: ['read', 'create', 'update', 'delete', 'export'],
    price_tier: ['read', 'create', 'update', 'approve'],
    business_document: ['read', 'update'],
  },
  order_manager: {
    order: ['read', 'create', 'update', 'export'],
    business_account: ['read'],
    business_document: ['read'],
  },
  logistics_operator: {
    order: ['read', 'update'],
    business_account: ['read'],
  },
  finance_manager: {
    order: ['read', 'export'],
    export: ['read', 'export'],
    export_financial: ['read', 'export', 'approve'],
    refund: ['read', 'create', 'refund', 'approve'],
    price_tier: ['read'],
  },
  support_agent: {
    order: ['read'],
    business_account: ['read'],
    business_document: ['read'],
    refund: ['read', 'create'],
  },
  compliance_manager: {
    customs_rule: ['read', 'create', 'update', 'delete', 'approve'],
    customs_document: ['read', 'create', 'update', 'delete'],
    country: ['read'],
    product: ['read', 'update'],
    business_document: ['read', 'update'],
    business_account: ['read'],
  },
  marketing_manager: {
    product: ['read', 'update'],
    business_account: ['read'],
  },
  analyst_readonly: {
    order: ['read'],
    product: ['read'],
    audit_log: ['read'],
  },
};

export const FOUR_EYES = new Set<string>([
  'super_admin:price_tier:update',
  'catalog_manager:price_tier:update',
  'super_admin:export_financial:export',
  'finance_manager:export_financial:export',
  'super_admin:refund:refund',
  'finance_manager:refund:refund',
  'super_admin:admin_role:manage_roles',
  'super_admin:country:update',
]);
