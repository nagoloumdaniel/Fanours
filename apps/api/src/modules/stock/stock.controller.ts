import { Body, Controller, Get, Inject, Post, Query, Req } from '@nestjs/common';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import { inventoryItem, inventoryMovement, warehouse } from '@fanours/db';
import { RECENT_MFA_MS } from '@fanours/domain';
import type { Request } from 'express';
import { z } from 'zod';
import { adminWrite } from '../../common/admin-write.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import { reply } from '../../common/http.js';
import { text } from '../../common/input.js';
import { authOf } from '../auth/auth.controller.js';
import { idOutput } from '../catalog/contracts.js';
import { RequirePermission } from '../rbac/rbac.guard.js';
import { StockService } from './stock.service.js';

/** Au-delà, la correction est dite massive. Valeur à valider (décision propriétaire). */
export const BULK_ADJUSTMENT_LIMIT = 1000;
/** Les corrections s'additionnent sur cette durée, par article et par personne. */
const BULK_WINDOW_MS = 24 * 60 * 60 * 1000;

const stockQuery = z.strictObject({ variantId: z.uuid() });
const warehouseInput = z.strictObject({
  code: z.string().regex(/^[A-Z0-9-]{1,20}$/),
  name: text().trim().min(1).max(80),
  country: z.string().regex(/^[A-Z]{2}$/),
  timezone: z
    .string()
    .regex(/^[A-Za-z_]+(\/[A-Za-z_]+){0,2}$/)
    .default('UTC'),
});
const adjustment = z.strictObject({
  variantId: z.uuid(),
  warehouseId: z.uuid(),
  delta: z
    .number()
    .int()
    .min(-1_000_000)
    .max(1_000_000)
    .refine((value) => value !== 0),
  reason: text().trim().min(3).max(200),
  idempotencyKey: z.uuid(),
});

@Controller('v1/admin')
export class StockController {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(StockService) private readonly stock: StockService,
  ) {}

  @RequirePermission('stock', 'read')
  @Get('warehouses')
  async warehouses(@Req() request: Request) {
    const rows = await this.deps.db.select().from(warehouse).orderBy(asc(warehouse.code));
    return reply(request, z.unknown(), rows);
  }

  @RequirePermission('stock', 'update')
  @Post('warehouses')
  async createWarehouse(@Body() body: unknown, @Req() request: Request) {
    const input = warehouseInput.parse(body);
    const created = await adminWrite(
      this.deps,
      request,
      { action: 'warehouse.created', objectType: 'warehouse', metadata: { input } },
      async (tx) => {
        const [row] = await tx.insert(warehouse).values(input).returning({ id: warehouse.id });
        return row!;
      },
    );
    return reply(request, idOutput, created);
  }

  @RequirePermission('stock', 'read')
  @Get('stock')
  async levels(@Query() query: unknown, @Req() request: Request) {
    const { variantId } = stockQuery.parse(query);
    const rows = await this.deps.db
      .select()
      .from(inventoryItem)
      .where(eq(inventoryItem.variantId, variantId));
    return reply(request, z.unknown(), {
      available: await this.stock.availableQuantity(variantId),
      items: rows.map((row) => ({ ...row, updatedAt: row.updatedAt.toISOString() })),
    });
  }

  @RequirePermission('stock', 'update')
  @Post('stock/adjustments')
  async adjust(@Body() body: unknown, @Req() request: Request) {
    const input = adjustment.parse(body);
    const age = Date.now() - (authOf(request).mfaVerifiedAt?.getTime() ?? 0);
    const metadata: Record<string, unknown> = { input };
    const result = await adminWrite(
      this.deps,
      request,
      { action: 'stock.adjusted', objectType: 'inventory_item', metadata },
      async (tx) => {
        const done = await this.stock.adjust(
          tx,
          input,
          authOf(request).userId,
          request.correlationId,
        );
        // Correction massive : le second facteur doit être récent. Compté après
        // l'écriture, sous le verrou de l'article ; le refus annule tout.
        if (age > RECENT_MFA_MS) {
          const [recent] = await tx
            .select({ total: sql<number>`coalesce(sum(abs(${inventoryMovement.qty})), 0)::int` })
            .from(inventoryMovement)
            .where(
              and(
                eq(inventoryMovement.itemId, done.id),
                eq(inventoryMovement.kind, 'adjust'),
                gt(inventoryMovement.occurredAt, new Date(Date.now() - BULK_WINDOW_MS)),
              ),
            );
          // Et par personne : répartir sur plusieurs articles ne contourne rien. Le verrou
          // empêche deux envois simultanés de se compter l'un sans l'autre.
          const actor = authOf(request).userId;
          await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${'stock:' + actor}))`);
          const [mine] = await tx
            .select({ total: sql<number>`coalesce(sum(abs(${inventoryMovement.qty})), 0)::int` })
            .from(inventoryMovement)
            .where(
              and(
                eq(inventoryMovement.actorId, actor),
                eq(inventoryMovement.kind, 'adjust'),
                gt(inventoryMovement.occurredAt, new Date(Date.now() - BULK_WINDOW_MS)),
              ),
            );
          if (Math.max(recent!.total, mine!.total) > BULK_ADJUSTMENT_LIMIT) {
            throw new ApiError('mfa_required');
          }
        }
        // Lu par adminWrite après l'effet : avant et après dans le journal.
        metadata['before'] = done.before;
        metadata['after'] = done.after;
        return done;
      },
    );
    return reply(request, idOutput, { id: result.id });
  }
}
