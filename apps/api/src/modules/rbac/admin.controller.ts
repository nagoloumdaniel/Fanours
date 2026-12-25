import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import { desc, lt } from 'drizzle-orm';
import { auditLog } from '@fanours/db';
import { ROLES } from '@fanours/domain';
import type { Request } from 'express';
import { z } from 'zod';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { reply } from '../../common/http.js';
import { authOf } from '../auth/auth.controller.js';
import { RequirePermission, RequireStaff } from './rbac.guard.js';
import { RbacService } from './rbac.service.js';

const sessionOutput = z.strictObject({
  userId: z.uuid(),
  roles: z.array(z.enum(ROLES)),
  permissions: z.array(z.string()),
});

const auditQuery = z.strictObject({
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

const auditOutput = z.strictObject({
  entries: z.array(
    z.strictObject({
      id: z.number(),
      occurredAt: z.iso.datetime(),
      actorId: z.string().nullable(),
      action: z.string(),
      objectType: z.string(),
      objectId: z.string(),
      result: z.string(),
      correlationId: z.string(),
    }),
  ),
});

@Controller('v1/admin')
export class AdminController {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(RbacService) private readonly rbac: RbacService,
  ) {}

  @RequireStaff()
  @Get('session')
  async session(@Req() request: Request) {
    const auth = authOf(request);
    return reply(request, sessionOutput, {
      userId: auth.userId,
      roles: [...auth.roles],
      permissions: [...(await this.rbac.permissionsOf(auth))].sort(),
    });
  }

  @RequirePermission('audit_log', 'read')
  @Get('audit-log')
  async auditLog(@Query() query: unknown, @Req() request: Request) {
    const { before, limit } = auditQuery.parse(query);
    const rows = await this.deps.db
      .select({
        id: auditLog.id,
        occurredAt: auditLog.occurredAt,
        actorId: auditLog.actorId,
        action: auditLog.action,
        objectType: auditLog.objectType,
        objectId: auditLog.objectId,
        result: auditLog.result,
        correlationId: auditLog.correlationId,
      })
      .from(auditLog)
      .where(before === undefined ? undefined : lt(auditLog.id, before))
      .orderBy(desc(auditLog.id))
      .limit(limit);
    return reply(request, auditOutput, {
      entries: rows.map((row) => ({ ...row, occurredAt: row.occurredAt.toISOString() })),
    });
  }
}
