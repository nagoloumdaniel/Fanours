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
  /** Adresses, identifiant fiscal et notes internes : lire une commande ne suffit pas. */
  'order_confidential',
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
  'stock',
  'content_page',
  'support_ticket',
  /** Agrégats de la vue globale, sans donnée personnelle. */
  'analytics',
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

// Gel profond : un Set gelé resterait modifiable par add() et delete().
function deepFreeze<T extends object>(value: T): Readonly<T> {
  for (const child of Object.values(value)) {
    if (typeof child === 'object' && child !== null) deepFreeze(child);
  }
  return Object.freeze(value);
}

export const PERMISSIONS: PermissionTable = deepFreeze<PermissionTable>({
  super_admin: {
    analytics: ['read'],
    order_confidential: ['read'],
    order: ['read', 'create', 'update', 'delete', 'export'],
    product: ['read', 'create', 'update', 'delete', 'export'],
    price_tier: ['read', 'create', 'update', 'delete', 'export', 'approve'],
    export: ['read', 'export'],
    export_financial: ['read', 'update', 'export', 'approve'],
    refund: ['read', 'create', 'refund', 'approve'],
    admin_role: ['read', 'update', 'manage_roles', 'approve'],
    audit_log: ['read', 'export'],
    customs_rule: ['read', 'create', 'update', 'delete', 'approve'],
    country: ['read', 'update', 'approve'],
    business_document: ['read', 'create', 'update', 'delete'],
    business_account: ['read', 'create', 'update', 'delete', 'approve'],
    customs_document: ['read', 'create', 'update', 'delete', 'approve'],
    stock: ['read', 'update'],
    content_page: ['read', 'create', 'update', 'delete'],
    support_ticket: ['read', 'update'],
  },
  catalog_manager: {
    product: ['read', 'create', 'update', 'delete', 'export'],
    price_tier: ['read', 'create', 'update', 'approve'],
    stock: ['read', 'update'],
  },
  order_manager: {
    analytics: ['read'],
    support_ticket: ['read', 'update'],
    order_confidential: ['read'],
    order: ['read', 'create', 'update', 'export'],
    business_account: ['read'],
  },
  logistics_operator: {
    order_confidential: ['read'],
    order: ['read', 'update'],
    stock: ['read', 'update'],
    business_account: ['read'],
  },
  finance_manager: {
    analytics: ['read'],
    support_ticket: ['read'],
    audit_log: ['read', 'export'],
    order: ['read', 'export'],
    export: ['read', 'export'],
    export_financial: ['read', 'update', 'export', 'approve'],
    refund: ['read', 'create', 'refund', 'approve'],
    price_tier: ['read'],
  },
  support_agent: {
    support_ticket: ['read', 'update'],
    order: ['read'],
    business_account: ['read'],
    // Cahier §16.12 : le support ne rembourse pas. Pas d'action « demander » distincte.
    refund: ['read'],
  },
  compliance_manager: {
    audit_log: ['read', 'export'],
    order_confidential: ['read'],
    // Elle confirme des commandes et valide leurs justificatifs.
    order: ['read'],
    customs_rule: ['read', 'create', 'update', 'delete', 'approve'],
    customs_document: ['read', 'create', 'update', 'delete', 'approve'],
    country: ['read', 'approve'],
    product: ['read', 'update'],
    business_document: ['read', 'update'],
    business_account: ['read', 'update', 'approve'],
  },
  marketing_manager: {
    analytics: ['read'],
    content_page: ['read', 'create', 'update', 'delete'],
    product: ['read', 'update'],
    business_account: ['read'],
  },
  analyst_readonly: {
    analytics: ['read'],
    content_page: ['read'],
    order: ['read'],
    product: ['read'],
    audit_log: ['read'],
  },
});

export type PermissionCode = `${Role}:${Resource}:${Action}`;

// Qui approuve. L'approbateur est toujours une autre personne que le demandeur
// (contrainte no_self_approval).
const PRICE_APPROVERS: readonly Role[] = ['super_admin', 'catalog_manager'];
const FINANCE_APPROVERS: readonly Role[] = ['super_admin', 'finance_manager'];
const ROLE_APPROVERS: readonly Role[] = ['super_admin'];
const COMPLIANCE_APPROVERS: readonly Role[] = ['super_admin', 'compliance_manager'];

export const FOUR_EYES: Readonly<Partial<Record<PermissionCode, readonly Role[]>>> = deepFreeze<
  Partial<Record<PermissionCode, readonly Role[]>>
>({
  'super_admin:price_tier:create': PRICE_APPROVERS,
  'super_admin:price_tier:update': PRICE_APPROVERS,
  'super_admin:price_tier:delete': PRICE_APPROVERS,
  'catalog_manager:price_tier:create': PRICE_APPROVERS,
  'catalog_manager:price_tier:update': PRICE_APPROVERS,
  'super_admin:export_financial:export': FINANCE_APPROVERS,
  'finance_manager:export_financial:export': FINANCE_APPROVERS,
  'super_admin:refund:refund': FINANCE_APPROVERS,
  'finance_manager:refund:refund': FINANCE_APPROVERS,
  'super_admin:admin_role:update': ROLE_APPROVERS,
  'super_admin:admin_role:manage_roles': ROLE_APPROVERS,
  'super_admin:country:update': COMPLIANCE_APPROVERS,
  'super_admin:business_account:approve': COMPLIANCE_APPROVERS,
  'compliance_manager:business_account:approve': COMPLIANCE_APPROVERS,
  'super_admin:customs_rule:create': COMPLIANCE_APPROVERS,
  'super_admin:customs_rule:update': COMPLIANCE_APPROVERS,
  'compliance_manager:customs_rule:create': COMPLIANCE_APPROVERS,
  'compliance_manager:customs_rule:update': COMPLIANCE_APPROVERS,
  'super_admin:customs_document:update': COMPLIANCE_APPROVERS,
  'compliance_manager:customs_document:update': COMPLIANCE_APPROVERS,
});

/** Types de demandes à double contrôle et permissions qu'ils couvrent. */
export const APPROVAL_PERMISSIONS = deepFreeze({
  refund: ['refund:refund'],
  financial_export: ['export_financial:export'],
  price_tier_change: ['price_tier:create', 'price_tier:update', 'price_tier:delete'],
  role_change: ['admin_role:update', 'admin_role:manage_roles'],
  country_suspension: ['country:update'],
  trade_rule_change: ['customs_rule:create', 'customs_rule:update'],
  product_compliance_change: ['customs_document:update'],
  business_verification: ['business_account:approve'],
} as const satisfies Record<string, readonly `${Resource}:${Action}`[]>);

export type ApprovalKind = keyof typeof APPROVAL_PERMISSIONS;

/** Rôles qui peuvent approuver ce type pour un demandeur ; vide s'il ne peut pas le demander. */
export function approversFor(requester: readonly Role[], kind: ApprovalKind): readonly Role[] {
  return requester.flatMap((role) =>
    APPROVAL_PERMISSIONS[kind].flatMap((permission) => FOUR_EYES[`${role}:${permission}`] ?? []),
  );
}

/** Durée pendant laquelle un second facteur saisi vaut pour une action privilégiée. */
export const RECENT_MFA_MS = 10 * 60 * 1000;

/** Pour une lecture sensible servie par une route qui ne l'exige pas en entier. */
export const hasRecentMfa = (verifiedAt: Date | null, now = Date.now()) =>
  now - (verifiedAt?.getTime() ?? 0) <= RECENT_MFA_MS;

/** Argent, rôles, règles et justificatifs : le second facteur doit être récent. */
export const PRIVILEGED: readonly `${Resource}:${Action}`[] = deepFreeze([
  'admin_role:update',
  'admin_role:manage_roles',
  'admin_role:approve',
  'refund:refund',
  'refund:approve',
  'export_financial:update',
  'export_financial:export',
  'export_financial:approve',
  'price_tier:create',
  'price_tier:update',
  'price_tier:delete',
  'price_tier:approve',
  'country:update',
  'country:approve',
  'customs_rule:create',
  'customs_rule:update',
  'customs_rule:approve',
  'business_account:approve',
  'business_document:read',
  'customs_document:approve',
  'audit_log:export',
]);
