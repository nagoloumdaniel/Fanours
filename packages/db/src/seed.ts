import { notInArray } from 'drizzle-orm';
import { PERMISSIONS, RESOURCES, ROLES, type Role } from '@fanours/domain';
import { createDb, createPool, withTransaction } from './client.js';
import { permission, role, user, userRole } from './schema.js';

const ROLE_LABELS: Record<Role, string> = {
  super_admin: 'Super administrateur',
  catalog_manager: 'Gestionnaire catalogue',
  order_manager: 'Gestionnaire commandes',
  logistics_operator: 'Operateur logistique',
  finance_manager: 'Responsable finance',
  support_agent: 'Agent support',
  compliance_manager: 'Responsable conformite',
  marketing_manager: 'Responsable marketing',
  analyst_readonly: 'Analyste lecture seule',
};

/** Idempotent, avec la connexion propriétaire. `demoUser` crée un compte factice : environnements local et test seuls. */
export async function seed(
  connectionString: string,
  { demoUser = false }: { demoUser?: boolean } = {},
): Promise<void> {
  const pool = createPool(connectionString);
  try {
    await withTransaction(createDb(pool), async (tx) => {
      await tx
        .insert(role)
        .values(ROLES.map((code) => ({ code, label: ROLE_LABELS[code] })))
        .onConflictDoNothing();

      const permissions = ROLES.flatMap((roleCode) =>
        RESOURCES.flatMap((resource) =>
          (PERMISSIONS[roleCode]?.[resource] ?? []).map((action) => ({
            code: `${roleCode}:${resource}:${action}`,
            roleCode,
            resource,
            action,
          })),
        ),
      );
      await tx.insert(permission).values(permissions).onConflictDoNothing();
      // Une permission retirée du code doit disparaître de la base.
      await tx.delete(permission).where(
        notInArray(
          permission.code,
          permissions.map(({ code }) => code),
        ),
      );

      if (!demoUser) return;
      const [analyst] = await tx
        .insert(user)
        .values({
          email: 'analyste@fanours.local',
          emailNormalized: 'analyste@fanours.local',
          displayName: 'Analyste lecture seule',
          emailVerifiedAt: new Date(),
        })
        .onConflictDoNothing()
        .returning({ id: user.id });
      if (analyst !== undefined) {
        await tx
          .insert(userRole)
          .values({ userId: analyst.id, roleCode: 'analyst_readonly', isBootstrap: true });
      }
    });
  } finally {
    await pool.end();
  }
}
