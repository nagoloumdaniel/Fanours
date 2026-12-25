import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import {
  appendOutboxEvent,
  expireHeld,
  finishReservation,
  inventoryItem,
  inventoryMovement,
  lockInventory,
  moveStock,
  publishStockEvent,
  stockReservation,
  type ReservationEnd,
  type Transaction,
} from '@fanours/db';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';

export const RESERVATION_TTL_SECONDS = 15 * 60;

export interface ReserveInput {
  readonly cartId: string;
  readonly variantId: string;
  readonly quantity: number;
  readonly idempotencyKey: string;
  readonly correlationId: string;
  readonly ttlSeconds?: number;
}

export type ReserveResult =
  | { readonly reserved: true; readonly reservationId: string; readonly expiresAt: Date }
  | { readonly reserved: false; readonly reason: 'invalid_quantity' | 'insufficient_stock' };

export interface AdjustInput {
  readonly variantId: string;
  readonly warehouseId: string;
  readonly delta: number;
  readonly reason: string;
  readonly idempotencyKey: string;
}

type Item = typeof inventoryItem.$inferSelect;

const available = (item: Item) =>
  item.onHand - item.reserved - item.damaged - item.inQualityControl - item.safetyStock;

/** Verrouillage et soldes : voir `packages/db/src/stock.ts`, partagé avec le worker. */
@Injectable()
export class StockService {
  constructor(@Inject(DEPS) private readonly deps: AppDeps) {}

  async availableQuantity(variantId: string): Promise<number> {
    const rows = await this.deps.db
      .select()
      .from(inventoryItem)
      .where(eq(inventoryItem.variantId, variantId));
    return rows.reduce((total, item) => total + Math.max(0, available(item)), 0);
  }

  /** Une réservation tient dans un seul entrepôt. */
  async reserve(input: ReserveInput): Promise<ReserveResult> {
    const { variantId, quantity, idempotencyKey } = input;
    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
      return { reserved: false, reason: 'invalid_quantity' };
    }
    return this.deps.db.transaction(async (tx) => {
      await lockInventory(tx, variantId);
      // Lu sous verrou : une double soumission voit la réservation de la première.
      const [same] = await tx
        .select()
        .from(stockReservation)
        .where(eq(stockReservation.idempotencyKey, idempotencyKey));
      if (same) {
        if (same.cartId !== input.cartId || same.variantId !== variantId || same.qty !== quantity) {
          throw new ApiError('conflict');
        }
        if (same.state !== 'held') throw new ApiError('conflict');
        return { reserved: true, reservationId: same.id, expiresAt: same.expiresAt };
      }

      await expireHeld(tx, variantId, input.correlationId);
      // Relu après les libérations.
      const item = (await lockInventory(tx, variantId)).find((row) => available(row) >= quantity);
      if (!item) return { reserved: false, reason: 'insufficient_stock' };

      const ttl = input.ttlSeconds ?? RESERVATION_TTL_SECONDS;
      const [created] = await tx
        .insert(stockReservation)
        .values({
          cartId: input.cartId,
          variantId,
          warehouseId: item.warehouseId,
          qty: quantity,
          idempotencyKey,
          expiresAt: sql`now() + make_interval(secs => ${ttl})`,
        })
        .returning();
      const held = created!;
      await moveStock(tx, item.id, { reserved: quantity }, 'reserve', quantity, held.id);
      await publishStockEvent(tx, 'stock.reserved', held, input.correlationId);
      return { reserved: true, reservationId: held.id, expiresAt: held.expiresAt };
    });
  }

  release(reservationId: string, correlationId: string): Promise<boolean> {
    return this.end(reservationId, 'released', correlationId);
  }

  /** La marchandise sort du stock. Refusé si la réservation a expiré. */
  convert(reservationId: string, correlationId: string): Promise<boolean> {
    return this.end(reservationId, 'converted', correlationId);
  }

  /** Dans la transaction d'administration appelante, qui écrit l'audit. */
  async adjust(tx: Transaction, input: AdjustInput, actorId: string, correlationId: string) {
    const key = { warehouseId: input.warehouseId, variantId: input.variantId };
    await tx.insert(inventoryItem).values(key).onConflictDoNothing();
    const [item] = await tx
      .select()
      .from(inventoryItem)
      .where(
        and(
          eq(inventoryItem.warehouseId, key.warehouseId),
          eq(inventoryItem.variantId, key.variantId),
        ),
      )
      .for('update');
    const locked = item!;
    // La clé unique refuse le rejeu : conflit, sans second mouvement.
    await tx.insert(inventoryMovement).values({
      itemId: locked.id,
      kind: 'adjust',
      qty: input.delta,
      reason: input.reason,
      actorId,
      idempotencyKey: `adjust:${input.idempotencyKey}`,
    });
    const onHand = locked.onHand + input.delta;
    if (onHand < locked.reserved + locked.damaged + locked.inQualityControl) {
      throw new ApiError('conflict');
    }
    await tx
      .update(inventoryItem)
      .set({ onHand, updatedAt: new Date() })
      .where(eq(inventoryItem.id, locked.id));
    await appendOutboxEvent(tx, {
      eventType: 'stock.adjusted',
      aggregateType: 'variant',
      aggregateId: input.variantId,
      payload: { warehouseId: input.warehouseId, delta: input.delta },
      correlationId,
      idempotencyKey: `stock.adjusted:${input.idempotencyKey}`,
    });
    return { id: locked.id, before: locked.onHand, after: onHand };
  }

  private async end(reservationId: string, state: ReservationEnd, correlationId: string) {
    return this.deps.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(stockReservation)
        .where(eq(stockReservation.id, reservationId));
      if (!row) return false;
      await lockInventory(tx, row.variantId);
      return finishReservation(tx, row, state, correlationId);
    });
  }
}
