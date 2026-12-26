import { Inject, Injectable } from '@nestjs/common';
import { inArray } from 'drizzle-orm';
import { permission } from '@fanours/db';
import { PRIVILEGED, RECENT_MFA_MS, type Action, type Resource } from '@fanours/domain';
import { writeAudit } from '../../common/audit.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import type { Client } from '../../common/http.js';
import type { SessionContext } from '../auth/sessions.js';

@Injectable()
export class RbacService {
  constructor(@Inject(DEPS) private readonly deps: AppDeps) {}

  /** `ressource:action` présents en base pour ces rôles. */
  async seesConfidential(context: SessionContext): Promise<boolean> {
    return (await this.permissionsOf(context)).has('order_confidential:read');
  }

  async permissionsOf(context: SessionContext): Promise<Set<string>> {
    if (context.roles.length === 0) return new Set();
    const rows = await this.deps.db
      .select({ resource: permission.resource, action: permission.action })
      .from(permission)
      .where(inArray(permission.roleCode, [...context.roles]));
    return new Set(rows.map((row) => `${row.resource}:${row.action}`));
  }

  /** Refus par défaut : un rôle, le second facteur, puis la permission en base. */
  async assertStaff(
    context: SessionContext,
    required: { resource: Resource; action: Action } | 'staff' | undefined,
    client: Client,
  ): Promise<void> {
    if (context.roles.length > 0 && !context.mfaEnabled) throw new ApiError('mfa_required');
    const name =
      required === undefined || required === 'staff'
        ? required
        : `${required.resource}:${required.action}`;
    const allowed =
      context.roles.length > 0 &&
      name !== undefined &&
      (name === 'staff' || (await this.permissionsOf(context)).has(name));
    if (allowed) {
      const age = Date.now() - (context.mfaVerifiedAt?.getTime() ?? 0);
      // Le navigateur demande alors un nouveau code (`mfa/elevate`).
      if ((PRIVILEGED as readonly string[]).includes(name) && age > RECENT_MFA_MS) {
        throw new ApiError('mfa_required');
      }
      return;
    }

    await writeAudit(this.deps.db, {
      action: 'rbac.denied',
      objectType: 'permission',
      objectId: name ?? 'undeclared',
      actorId: context.userId,
      result: 'denied',
      ipHash: client.ipHash,
      correlationId: client.correlationId,
    });
    throw new ApiError('forbidden');
  }
}
