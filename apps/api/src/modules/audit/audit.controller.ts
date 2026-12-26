// Journal d'audit : recherche, intégrité, export tracé. Rien ne s'y modifie.
import { Body, Controller, Get, HttpCode, Inject, Post, Query, Req } from '@nestjs/common';
import { and, desc, eq, gte, like, lt, sql, type SQL } from 'drizzle-orm';
import { auditLog, verifyAuditChain } from '@fanours/db';
import { hasRecentMfa, toCsv } from '@fanours/domain';
import type { Request } from 'express';
import { z } from 'zod';
import { writeAudit } from '../../common/audit.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { reply } from '../../common/http.js';
import { text } from '../../common/input.js';
import { RATE_LIMITS, rateLimit } from '../../common/rate-limit.js';
import { authOf } from '../auth/auth.controller.js';
import { RequirePermission } from '../rbac/rbac.guard.js';
import { RbacService } from '../rbac/rbac.service.js';

const EXPORT_LIMIT = 10_000;

const filters = {
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  actorId: z.uuid().optional(),
  /** Début du nom d'action : `order.` trouve toutes les actions de commande. */
  action: text().max(80).optional(),
  objectType: text().max(80).optional(),
  objectId: text().max(80).optional(),
  result: z.enum(['success', 'failure', 'denied', 'ignored']).optional(),
  correlationId: text().max(80).optional(),
};
const search = z.strictObject({
  ...filters,
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
const exportInput = z.strictObject(filters);

/** Liste blanche : une clé inconnue n'est jamais montrée. */
const SHOWN = new Set([
  'approverId',
  'basis',
  'day',
  'exportId',
  'limit',
  'lineId',
  'ownerId',
  'provider',
  'quantity',
  'reason',
  'rows',
  'runId',
  'status',
  'transitionId',
]);
const shown = (metadata: unknown) =>
  Object.fromEntries(
    Object.entries((metadata ?? {}) as Record<string, unknown>).map(([key, value]) => [
      key,
      SHOWN.has(key) && typeof value !== 'object' ? value : '[redacted]',
    ]),
  );

const literal = (value: string) => value.replace(/[\\%_]/g, '\\$&');

function where(filter: z.infer<typeof exportInput>, before?: number): SQL | undefined {
  return and(
    before === undefined ? undefined : lt(auditLog.id, before),
    filter.from ? gte(auditLog.occurredAt, new Date(`${filter.from}T00:00:00Z`)) : undefined,
    filter.to
      ? lt(auditLog.occurredAt, new Date(Date.parse(`${filter.to}T00:00:00Z`) + 86_400_000))
      : undefined,
    filter.actorId ? eq(auditLog.actorId, filter.actorId) : undefined,
    filter.action ? like(auditLog.action, `${literal(filter.action)}%`) : undefined,
    filter.objectType ? eq(auditLog.objectType, filter.objectType) : undefined,
    filter.objectId ? eq(auditLog.objectId, filter.objectId) : undefined,
    filter.result ? eq(auditLog.result, filter.result) : undefined,
    filter.correlationId ? eq(auditLog.correlationId, filter.correlationId) : undefined,
  );
}

@Controller('v1/admin/audit-log')
export class AuditController {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(RbacService) private readonly rbac: RbacService,
  ) {}

  private rows(condition: SQL | undefined, limit: number) {
    return this.deps.db
      .select()
      .from(auditLog)
      .where(condition)
      .orderBy(desc(auditLog.id))
      .limit(limit);
  }

  @RequirePermission('audit_log', 'read')
  @Get()
  async list(@Query() query: unknown, @Req() request: Request) {
    const { before, limit, ...filter } = search.parse(query);
    const rows = await this.rows(where(filter, before), limit);
    // Le détail d'une entrée est réservé à qui peut aussi exporter le journal.
    const actor = authOf(request);
    const detailed =
      (await this.rbac.permissionsOf(actor)).has('audit_log:export') &&
      hasRecentMfa(actor.mfaVerifiedAt);
    return reply(request, z.unknown(), {
      entries: rows.map((row) => ({
        id: row.id,
        occurredAt: row.occurredAt.toISOString(),
        actorId: row.actorId,
        action: row.action,
        objectType: row.objectType,
        objectId: row.objectId,
        result: row.result,
        correlationId: row.correlationId,
        ...(detailed ? { metadata: shown(row.metadata) } : {}),
      })),
    });
  }

  @RequirePermission('audit_log', 'read')
  @Get('verify')
  async verify(@Req() request: Request) {
    // Lecture de tout le journal : une limite par personne, pour qu'une seule n'épuise pas
    // celle de toute l'équipe, puis une limite commune.
    await rateLimit(
      this.deps.redis,
      `audit-verify:${authOf(request).userId}`,
      RATE_LIMITS.auditVerifyActor,
    );
    await rateLimit(this.deps.redis, 'audit-verify', RATE_LIMITS.auditVerify);
    const found = await this.deps.db.transaction(async (tx) => {
      // Une lecture complète dépasse le délai ordinaire d'une requête.
      await tx.execute(sql`SET LOCAL statement_timeout = '60s'`);
      return verifyAuditChain(tx);
    });
    return reply(request, z.unknown(), found);
  }

  @RequirePermission('audit_log', 'export')
  @Post('export')
  @HttpCode(200)
  async export(@Body() body: unknown, @Req() request: Request) {
    const filter = exportInput.parse(body);
    const rows = await this.rows(where(filter), EXPORT_LIMIT);
    const csv = toCsv([
      ['id', 'occurred_at', 'actor', 'action', 'object_type', 'object_id', 'result', 'correlation'],
      ...rows.map((row) => [
        row.id,
        row.occurredAt.toISOString(),
        row.actorId,
        row.action,
        row.objectType,
        row.objectId,
        row.result,
        row.correlationId,
      ]),
    ]);
    await writeAudit(this.deps.db, {
      action: 'audit.export',
      objectType: 'audit_log',
      objectId: 'export',
      actorId: authOf(request).userId,
      correlationId: request.correlationId,
      metadata: { rows: rows.length },
    });
    return reply(request, z.strictObject({ csv: z.string(), truncated: z.boolean() }), {
      csv,
      truncated: rows.length === EXPORT_LIMIT,
    });
  }
}
