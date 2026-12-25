import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import {
  appendOutboxEvent,
  cart,
  cartItem,
  expireHeld,
  finishReservation,
  inventoryItem,
  inventoryMovement,
  lockInventory,
  moveStock,
  product,
  productVariant,
  publishStockEvent,
  stockReservation,
  type ReservationEnd,
  type Transaction,
} from '@fanours/db';
import { MAX_LINE_QUANTITY, resolvePurchaseRules, type SalesMode } from '@fanours/domain';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';

export const RESERVATION_TTL_SECONDS = 15 * 60;

export interface ReserveInput {
  readonly cartId: string;
  /** Compte de la session, jamais une valeur du navigateur. */
  readonly userId: string;
  readonly variantId: string;
  readonly quantity: number;
  readonly idempotencyKey: string;
  readonly correlationId: string;
  readonly ttlSeconds?: number;
  /** Le panier est déjà devenu une commande : sa fermeture n'empêche pas la reprise. */
  readonly ordered?: boolean;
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
    const { quantity } = input;
    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
      return { reserved: false, reason: 'invalid_quantity' };
    }
    return this.deps.db.transaction((tx) => this.reserveIn(tx, input));
  }

  /**
   * Dans la transaction appelante. Le panier doit appartenir au compte, être
   * ouvert et contenir la quantité ; la variante doit être en vente.
   */
  async reserveIn(tx: Transaction, input: ReserveInput): Promise<ReserveResult> {
    const { variantId, quantity, idempotencyKey } = input;
    await this.assertReservable(tx, input);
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
    await this.assertWithinCart(tx, input);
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
  }

  /** Sans le bon panier, la réservation d'un autre est introuvable. */
  release(reservationId: string, cartId: string, correlationId: string): Promise<boolean> {
    return this.end(reservationId, cartId, 'released', correlationId);
  }

  /** La marchandise sort du stock. Refusé si la réservation a expiré. */
  convert(reservationId: string, cartId: string, correlationId: string): Promise<boolean> {
    return this.end(reservationId, cartId, 'converted', correlationId);
  }

  /** Comme `convert`, dans la transaction appelante. */
  async convertIn(tx: Transaction, reservationId: string, cartId: string, correlationId: string) {
    return this.endIn(tx, reservationId, cartId, 'converted', correlationId);
  }

  private async assertReservable(tx: Transaction, input: ReserveInput): Promise<void> {
    // Verrou du panier : la somme des réservations ne se calcule pas en parallèle.
    const [found] = await tx.select().from(cart).where(eq(cart.id, input.cartId)).for('update');
    if (!found || found.userId !== input.userId) {
      throw new ApiError('not_found');
    }
    if (found.closedAt !== null && !input.ordered) {
      throw new ApiError('not_found');
    }
    const [sold] = await tx
      .select({ product, variant: productVariant })
      .from(productVariant)
      .innerJoin(product, eq(product.id, productVariant.productId))
      .where(
        and(
          eq(productVariant.id, input.variantId),
          eq(productVariant.isActive, true),
          eq(product.status, 'published'),
        ),
      );
    if (!sold) throw new ApiError('not_found');
    const rules = resolvePurchaseRules({
      salesModes: sold.product.salesModes as SalesMode[],
      requestedMode: found.salesMode as SalesMode,
      moq: sold.product.moq,
      orderMultiple: sold.product.orderMultiple,
      variantMoq: sold.variant.moq,
      variantOrderMultiple: sold.variant.orderMultiple,
      quantity: input.quantity,
    });
    if (!rules.allowed || input.quantity > MAX_LINE_QUANTITY) {
      throw new ApiError('validation_failed');
    }
  }

  /** Jamais plus de stock retenu que la quantité présente au panier. */
  private async assertWithinCart(tx: Transaction, input: ReserveInput): Promise<void> {
    const [line] = await tx
      .select({ qty: cartItem.qty })
      .from(cartItem)
      .where(and(eq(cartItem.cartId, input.cartId), eq(cartItem.variantId, input.variantId)));
    const [held] = await tx
      .select({ total: sql<number>`coalesce(sum(${stockReservation.qty}), 0)::int` })
      .from(stockReservation)
      .where(
        and(
          eq(stockReservation.cartId, input.cartId),
          eq(stockReservation.variantId, input.variantId),
          eq(stockReservation.state, 'held'),
        ),
      );
    if (!line || held!.total + input.quantity > line.qty) throw new ApiError('validation_failed');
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

  private async end(
    reservationId: string,
    cartId: string,
    state: ReservationEnd,
    correlationId: string,
  ) {
    return this.deps.db.transaction((tx) =>
      this.endIn(tx, reservationId, cartId, state, correlationId),
    );
  }

  private async endIn(
    tx: Transaction,
    reservationId: string,
    cartId: string,
    state: ReservationEnd,
    correlationId: string,
  ) {
    const [row] = await tx
      .select()
      .from(stockReservation)
      .where(and(eq(stockReservation.id, reservationId), eq(stockReservation.cartId, cartId)));
    if (!row) return false;
    await lockInventory(tx, row.variantId);
    return finishReservation(tx, row, state, correlationId);
  }
}
