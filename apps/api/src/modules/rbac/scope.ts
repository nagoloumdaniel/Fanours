import { eq, type AnyColumn, type SQL } from 'drizzle-orm';
import { PERMISSIONS, type Action, type Resource, type Role } from '@fanours/domain';

export type Scope = 'all' | 'own';

/** Qui n'a pas la permission par un rôle ne voit que ses propres lignes. */
export function scopeFor(
  actor: { readonly roles: readonly Role[] },
  resource: Resource,
  action: Action,
): Scope {
  return actor.roles.some((role) => PERMISSIONS[role]?.[resource]?.includes(action))
    ? 'all'
    : 'own';
}

/** À placer dans le WHERE (anti-IDOR), jamais en filtre après lecture. */
export function scopeCondition(scope: Scope, owner: AnyColumn, userId: string): SQL | undefined {
  return scope === 'all' ? undefined : eq(owner, userId);
}
