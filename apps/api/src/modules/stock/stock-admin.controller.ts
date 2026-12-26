import { Body, Controller, Get, Inject, Param, Post, Put, Query, Req } from '@nestjs/common';
import { and, asc, desc, eq, gt, ilike, sql, type SQL } from 'drizzle-orm';
import {
  inventoryItem,
  inventoryMovement,
  productVariant,
  stockCount,
  stockCountLine,
  warehouse,
} from '@fanours/db';
import type { Request } from 'express';
import { z } from 'zod';
import { adminWrite } from '../../common/admin-write.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import { reply } from '../../common/http.js';
import { authOf } from '../auth/auth.controller.js';
import { idOutput, idParam } from '../catalog/contracts.js';
import { RequirePermission } from '../rbac/rbac.guard.js';

const quantity = z.number().int().min(0).max(1_000_000);
const levelsQuery = z.strictObject({
  q: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,64}$/)
    .optional(),
  warehouseId: z.uuid().optional(),
  low: z.enum(['true', 'false']).default('false'),
  after: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
const thresholds = z.strictObject({ safetyStock: quantity, reorderPoint: quantity });
const countLine = z.strictObject({ itemId: z.uuid(), counted: quantity });

const available = sql<number>`greatest(0, ${inventoryItem.onHand} - ${inventoryItem.reserved}
  - ${inventoryItem.damaged} - ${inventoryItem.inQualityControl} - ${inventoryItem.safetyStock})::int`;
/** Alerte : seuil posé et disponible descendu à ce niveau. */
const low = sql<boolean>`(${inventoryItem.reorderPoint} > 0
  AND ${available} <= ${inventoryItem.reorderPoint})`;

const columns = {
  id: inventoryItem.id,
  variantId: inventoryItem.variantId,
  warehouseId: inventoryItem.warehouseId,
  warehouse: warehouse.code,
  sku: productVariant.sku,
  name: sql<string | null>`(SELECT t.name FROM product_translation t
    WHERE t.product_id = ${productVariant.productId} AND t.locale = 'fr-FR')`,
  onHand: inventoryItem.onHand,
  reserved: inventoryItem.reserved,
  safetyStock: inventoryItem.safetyStock,
  reorderPoint: inventoryItem.reorderPoint,
  available,
  low,
};

@Controller('v1/admin/stock')
export class StockAdminController {
  constructor(@Inject(DEPS) private readonly deps: AppDeps) {}

  private rows(where: SQL | undefined, limit: number) {
    return this.deps.db
      .select(columns)
      .from(inventoryItem)
      .innerJoin(warehouse, eq(warehouse.id, inventoryItem.warehouseId))
      .innerJoin(productVariant, eq(productVariant.id, inventoryItem.variantId))
      .where(where)
      .orderBy(asc(inventoryItem.id))
      .limit(limit);
  }

  @RequirePermission('stock', 'read')
  @Get('levels')
  async levels(@Query() query: unknown, @Req() request: Request) {
    const { q, warehouseId, after, limit, ...rest } = levelsQuery.parse(query);
    const found = await this.rows(
      and(
        // « _ » est le seul joker que la saisie permet : il est échappé.
        q ? ilike(productVariant.sku, `${q.replaceAll('_', '\\_')}%`) : undefined,
        warehouseId ? eq(inventoryItem.warehouseId, warehouseId) : undefined,
        rest.low === 'true' ? low : undefined,
        after ? gt(inventoryItem.id, after) : undefined,
      ),
      limit + 1,
    );
    const items = found.slice(0, limit);
    return reply(request, z.unknown(), {
      items,
      next: found.length > limit ? items.at(-1)!.id : null,
    });
  }

  /** Pour saisir un premier mouvement : la variante désignée par son SKU exact. */
  @RequirePermission('stock', 'read')
  @Get('variants/:sku')
  async variant(@Param('sku') sku: string, @Req() request: Request) {
    const [found] = await this.deps.db
      .select({ id: productVariant.id })
      .from(productVariant)
      .where(eq(productVariant.sku, sku));
    if (!found) throw new ApiError('not_found');
    return reply(request, idOutput, found);
  }

  @RequirePermission('stock', 'read')
  @Get('items/:id/movements')
  async movements(@Param('id') key: string, @Req() request: Request) {
    const rows = await this.deps.db
      .select()
      .from(inventoryMovement)
      .where(eq(inventoryMovement.itemId, idParam.parse(key)))
      .orderBy(desc(inventoryMovement.occurredAt))
      .limit(50);
    return reply(
      request,
      z.unknown(),
      rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        qty: row.qty,
        reason: row.reason,
        at: row.occurredAt.toISOString(),
      })),
    );
  }

  @RequirePermission('stock', 'update')
  @Put('items/:id/thresholds')
  async setThresholds(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const id = idParam.parse(key);
    const input = thresholds.parse(body);
    const saved = await adminWrite(
      this.deps,
      request,
      { action: 'stock.thresholds_changed', objectType: 'inventory_item', metadata: { input } },
      async (tx) => {
        const [row] = await tx
          .update(inventoryItem)
          .set({ ...input, updatedAt: new Date() })
          .where(eq(inventoryItem.id, id))
          .returning({ id: inventoryItem.id });
        if (!row) throw new ApiError('not_found');
        return row;
      },
    );
    return reply(request, idOutput, saved);
  }

  @RequirePermission('stock', 'read')
  @Get('counts')
  async counts(@Req() request: Request) {
    const rows = await this.deps.db
      .select({
        id: stockCount.id,
        warehouse: warehouse.code,
        status: stockCount.status,
        startedAt: stockCount.startedAt,
      })
      .from(stockCount)
      .innerJoin(warehouse, eq(warehouse.id, stockCount.warehouseId))
      .orderBy(desc(stockCount.startedAt))
      .limit(50);
    return reply(
      request,
      z.unknown(),
      rows.map((row) => ({ ...row, startedAt: row.startedAt.toISOString() })),
    );
  }

  /** La base refuse (conflit) un second inventaire ouvert sur le même entrepôt. */
  @RequirePermission('stock', 'update')
  @Post('counts')
  async start(@Body() body: unknown, @Req() request: Request) {
    const { warehouseId } = z.strictObject({ warehouseId: z.uuid() }).parse(body);
    const startedBy = authOf(request).userId;
    const created = await adminWrite(
      this.deps,
      request,
      { action: 'stock.count_started', objectType: 'stock_count', metadata: { warehouseId } },
      async (tx) => {
        const [row] = await tx
          .insert(stockCount)
          .values({ warehouseId, startedBy })
          .returning({ id: stockCount.id });
        return row!;
      },
    );
    return reply(request, idOutput, created);
  }

  @RequirePermission('stock', 'read')
  @Get('counts/:id')
  async count(@Param('id') key: string, @Req() request: Request) {
    const id = idParam.parse(key);
    const [head] = await this.deps.db.select().from(stockCount).where(eq(stockCount.id, id));
    if (!head) throw new ApiError('not_found');
    const lines = await this.deps.db
      .select({
        itemId: stockCountLine.itemId,
        sku: productVariant.sku,
        expected: stockCountLine.expected,
        counted: stockCountLine.counted,
      })
      .from(stockCountLine)
      .innerJoin(inventoryItem, eq(inventoryItem.id, stockCountLine.itemId))
      .innerJoin(productVariant, eq(productVariant.id, inventoryItem.variantId))
      .where(eq(stockCountLine.countId, id))
      .orderBy(asc(productVariant.sku));
    const items = await this.rows(eq(inventoryItem.warehouseId, head.warehouseId), 500);
    return reply(request, z.unknown(), {
      id,
      status: head.status,
      lines,
      items: items.map((item) => ({ id: item.id, sku: item.sku, name: item.name })),
    });
  }

  /** L'attendu est le stock au moment de la saisie : les ventes passées depuis n'y comptent pas. */
  @RequirePermission('stock', 'update')
  @Put('counts/:id/lines')
  async record(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const id = idParam.parse(key);
    const { itemId, counted } = countLine.parse(body);
    await adminWrite(
      this.deps,
      request,
      { action: 'stock.counted', objectType: 'stock_count', metadata: { itemId, counted } },
      async (tx) => {
        const [head] = await tx
          .select()
          .from(stockCount)
          .where(eq(stockCount.id, id))
          .for('update');
        const [item] = await tx.select().from(inventoryItem).where(eq(inventoryItem.id, itemId));
        if (!head || !item || item.warehouseId !== head.warehouseId) {
          throw new ApiError('not_found');
        }
        if (head.status !== 'open') throw new ApiError('conflict');
        const line = { expected: item.onHand, counted };
        await tx
          .insert(stockCountLine)
          .values({ countId: id, itemId, ...line })
          .onConflictDoUpdate({
            target: [stockCountLine.countId, stockCountLine.itemId],
            set: line,
          });
        return { id };
      },
    );
    return reply(request, idOutput, { id });
  }

  /** Clôture : les écarts restent écrits. Les corriger est un ajustement motivé, à part. */
  @RequirePermission('stock', 'update')
  @Post('counts/:id/close')
  async close(@Param('id') key: string, @Req() request: Request) {
    const id = idParam.parse(key);
    const closedBy = authOf(request).userId;
    const closed = await adminWrite(
      this.deps,
      request,
      { action: 'stock.count_closed', objectType: 'stock_count' },
      async (tx) => {
        const [row] = await tx
          .update(stockCount)
          .set({ status: 'closed', closedBy, closedAt: new Date() })
          .where(and(eq(stockCount.id, id), eq(stockCount.status, 'open')))
          .returning({ id: stockCount.id });
        if (!row) throw new ApiError('conflict');
        return row;
      },
    );
    return reply(request, idOutput, closed);
  }
}
