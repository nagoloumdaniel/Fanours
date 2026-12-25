import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, lte, sql } from 'drizzle-orm';
import {
  appendOutboxEvent,
  inventoryItem,
  inventoryMovement,
  stockReservation,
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
type Reservation = typeof stockReservation.$inferSelect;
type End = 'released' | 'expired' | 'converted';

const available = (item: Item) =>
  item.onHand - item.reserved - item.damaged - item.inQualityControl - item.safetyStock;

/**
 * Ordre de verrouillage constant : la ligne d'inventaire d'abord, la
 * réservation ensuite. C'est ce verrou qui empêche la survente.
 */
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
      await this.lock(tx, variantId);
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

      await this.expireHeld(tx, variantId, input.correlationId);
      // Relu après les libérations.
      const item = (await this.lock(tx, variantId)).find((row) => available(row) >= quantity);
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
      await this.move(tx, item.id, { reserved: quantity }, 'reserve', quantity, held.id);
      await this.publish(tx, 'stock.reserved', held, input.correlationId);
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

  /** Pour le futur job planifié. `reserve` libère déjà les échéances de la variante demandée. */
  async expireReservations(correlationId: string): Promise<number> {
    const due = await this.deps.db
      .selectDistinct({ variantId: stockReservation.variantId })
      .from(stockReservation)
      .where(and(eq(stockReservation.state, 'held'), lte(stockReservation.expiresAt, sql`now()`)));
    let total = 0;
    for (const { variantId } of due) {
      total += await this.deps.db.transaction(async (tx) => {
        await this.lock(tx, variantId);
        return this.expireHeld(tx, variantId, correlationId);
      });
    }
    return total;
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

  private lock(tx: Transaction, variantId: string) {
    return tx
      .select()
      .from(inventoryItem)
      .where(eq(inventoryItem.variantId, variantId))
      .orderBy(asc(inventoryItem.id))
      .for('update');
  }

  private async expireHeld(tx: Transaction, variantId: string, correlationId: string) {
    const due = await tx
      .select()
      .from(stockReservation)
      .where(
        and(
          eq(stockReservation.variantId, variantId),
          eq(stockReservation.state, 'held'),
          lte(stockReservation.expiresAt, sql`now()`),
        ),
      );
    for (const row of due) await this.finish(tx, row, 'expired', correlationId);
    return due.length;
  }

  private async end(reservationId: string, state: End, correlationId: string) {
    return this.deps.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(stockReservation)
        .where(eq(stockReservation.id, reservationId));
      if (!row) return false;
      await this.lock(tx, row.variantId);
      return this.finish(tx, row, state, correlationId);
    });
  }

  /** La mise à jour conditionnelle garantit qu'une réservation ne se solde qu'une fois. */
  private async finish(tx: Transaction, row: Reservation, state: End, correlationId: string) {
    const changed = await tx
      .update(stockReservation)
      .set({ state })
      .where(
        and(
          eq(stockReservation.id, row.id),
          eq(stockReservation.state, 'held'),
          state === 'converted' ? gt(stockReservation.expiresAt, sql`now()`) : undefined,
        ),
      )
      .returning({ id: stockReservation.id });
    if (changed.length === 0) return false;
    const [item] = await tx
      .select({ id: inventoryItem.id })
      .from(inventoryItem)
      .where(
        and(
          eq(inventoryItem.warehouseId, row.warehouseId),
          eq(inventoryItem.variantId, row.variantId),
        ),
      );
    const sold = state === 'converted';
    await this.move(
      tx,
      item!.id,
      { reserved: -row.qty, onHand: sold ? -row.qty : 0 },
      sold ? 'out' : 'release',
      sold ? -row.qty : row.qty,
      row.id,
    );
    await this.publish(tx, sold ? 'stock.converted' : 'stock.released', row, correlationId);
    return true;
  }

  private async move(
    tx: Transaction,
    itemId: string,
    delta: { reserved: number; onHand?: number },
    kind: 'reserve' | 'release' | 'out',
    qty: number,
    reservationId: string,
  ) {
    await tx
      .update(inventoryItem)
      .set({
        reserved: sql`${inventoryItem.reserved} + ${delta.reserved}`,
        onHand: sql`${inventoryItem.onHand} + ${delta.onHand ?? 0}`,
        updatedAt: new Date(),
      })
      .where(eq(inventoryItem.id, itemId));
    await tx
      .insert(inventoryMovement)
      .values({ itemId, kind, qty, reason: `reservation.${kind}`, reservationId });
  }

  private publish(tx: Transaction, eventType: string, row: Reservation, correlationId: string) {
    return appendOutboxEvent(tx, {
      eventType,
      aggregateType: 'variant',
      aggregateId: row.variantId,
      payload: { reservationId: row.id, quantity: row.qty },
      correlationId,
      idempotencyKey: `${eventType}:${row.id}`,
    });
  }
}
