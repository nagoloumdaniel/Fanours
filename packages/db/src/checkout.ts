// Sorties d'une commande, partagées par l'API et le worker : stock, coupon, échéance.
import { ORDER_HOLD_SECONDS } from '@fanours/domain';
import { and, asc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import type { Database, Transaction } from './client.js';
import { notify } from './notify.js';
import { appendOutboxEvent } from './outbox.js';
import {
  cart,
  cartItem,
  orders,
  orderStatusEvent,
  payment,
  stockReservation,
} from './schema-commerce.js';
import { coupon, couponRedemption } from './schema-compliance.js';
import { finishReservation, lockInventory } from './stock.js';

/** Rend tout le stock retenu par un panier. Verrous pris par variante, dans un ordre fixe. */
export async function releaseCartStock(
  tx: Transaction,
  cartId: string,
  correlationId: string,
): Promise<void> {
  const held = await tx
    .select()
    .from(stockReservation)
    .where(and(eq(stockReservation.cartId, cartId), eq(stockReservation.state, 'held')))
    .orderBy(asc(stockReservation.variantId), asc(stockReservation.id));
  for (const row of held) {
    await lockInventory(tx, row.variantId);
    await finishReservation(tx, row, 'released', correlationId);
  }
}

/** L'usage d'un coupon est rendu une seule fois. */
export async function releaseCoupon(tx: Transaction, orderId: string): Promise<boolean> {
  const [released] = await tx
    .update(couponRedemption)
    .set({ releasedAt: sql`now()` })
    .where(and(eq(couponRedemption.orderId, orderId), isNull(couponRedemption.releasedAt)))
    .returning({ couponId: couponRedemption.couponId });
  if (!released) return false;
  await tx
    .update(coupon)
    .set({ redeemedCount: sql`${coupon.redeemedCount} - 1` })
    .where(eq(coupon.id, released.couponId));
  return true;
}

/**
 * Commandes jamais payées dont le délai est passé : transition T04 vers
 * `payment_failed`, stock et coupon rendus. Une transaction par commande.
 */
export async function expireOrders(
  database: Database,
  correlationId: string,
  holdSeconds: number = ORDER_HOLD_SECONDS,
  /** Ferme la page de paiement d'un essai abandonné, chez son prestataire. */
  closePage?: (reference: string, provider: string) => Promise<unknown>,
): Promise<number> {
  const stale = and(
    eq(orders.status, 'pending_payment'),
    lte(orders.placedAt, sql`now() - make_interval(secs => ${holdSeconds})`),
  );
  const due = await database.select({ id: orders.id }).from(orders).where(stale).limit(100);
  let total = 0;
  const pages: { reference: string | null; provider: string }[] = [];
  for (const { id } of due) {
    total += await database.transaction(async (tx) => {
      // La condition est relue par la mise à jour : un paiement arrivé entre-temps l'emporte.
      const [changed] = await tx
        .update(orders)
        .set({ status: 'payment_failed', updatedAt: new Date() })
        .where(and(eq(orders.id, id), stale))
        .returning();
      if (!changed) return 0;
      const abandoned = await tx
        .update(payment)
        .set({ status: 'expired', updatedAt: new Date() })
        .where(and(eq(payment.orderId, id), eq(payment.status, 'pending')))
        .returning({ reference: payment.providerPaymentId, provider: payment.provider });
      pages.push(...abandoned);
      await notify(
        tx,
        changed,
        'order_expired',
        `order_expired:${id}:${changed.placedAt?.getTime()}`,
        (changed.snapshot as { totalMinor: number }).totalMinor,
      );
      await tx.insert(orderStatusEvent).values({
        orderId: id,
        fromStatus: 'pending_payment',
        toStatus: 'payment_failed',
        actorType: 'system',
        reason: 'payment_window_expired',
        correlationId,
      });
      await releaseCartStock(tx, (changed.snapshot as { cartId: string }).cartId, correlationId);
      await releaseCoupon(tx, id);
      await appendOutboxEvent(tx, {
        eventType: 'order.payment_expired',
        aggregateType: 'order',
        aggregateId: id,
        payload: {},
        correlationId,
        idempotencyKey: `order.payment_expired:${id}:${changed.placedAt?.getTime()}`,
      });
      return 1;
    });
  }
  if (closePage) {
    // Après les écritures : un prestataire en panne ne retient ni stock ni coupon.
    const closed = await Promise.allSettled(
      pages.flatMap(({ reference, provider }) =>
        reference === null ? [] : [closePage(reference, provider)],
      ),
    );
    // La page expire seule ; l'erreur remonte pour être journalisée.
    const failed = closed.find((result) => result.status === 'rejected');
    if (failed) throw failed.reason;
  }
  return total;
}

const GUEST_CART_DAYS = 30;

/** Paniers sans compte abandonnés : ni commande ni réservation ne les référence. */
export async function purgeGuestCarts(database: Database): Promise<number> {
  return database.transaction(async (tx) => {
    const stale = await tx
      .select({ id: cart.id })
      .from(cart)
      .where(
        and(
          isNull(cart.userId),
          lte(cart.updatedAt, sql`now() - make_interval(days => ${GUEST_CART_DAYS})`),
          sql`NOT EXISTS (SELECT 1 FROM ${stockReservation} WHERE ${stockReservation.cartId} = ${cart.id})`,
        ),
      )
      .limit(500)
      .for('update', { skipLocked: true });
    if (stale.length === 0) return 0;
    const ids = stale.map((row) => row.id);
    await tx.delete(cartItem).where(inArray(cartItem.cartId, ids));
    await tx.delete(cart).where(inArray(cart.id, ids));
    return ids.length;
  });
}
