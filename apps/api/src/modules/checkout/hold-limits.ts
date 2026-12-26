import { orderLine, orders, orderStatusEvent, type Transaction } from '@fanours/db';
import {
  ABANDON_WINDOW_SECONDS,
  EXPIRY_COOLDOWN_SECONDS,
  MAX_ABANDONED_ORDERS,
  MAX_PENDING_ORDERS,
  exceedsHeldCaps,
  type HeldAmount,
} from '@fanours/domain';
import { numericToMinor } from '@fanours/pricing';
import { and, eq, gt, inArray, isNull, or, sql } from 'drizzle-orm';
import { ApiError } from '../../common/errors.js';

/**
 * À appeler avant toute réservation d'une commande non payée (création, relance).
 * Le verrou par compte sérialise deux demandes simultanées.
 */
export async function assertCanHold(
  tx: Transaction,
  userId: string,
  next: HeldAmount & { readonly units: number },
  /** `negotiated` : devis convenu avec l'équipe, sans plafond de montant ni de quantité. */
  options: { readonly newOrder: boolean; readonly negotiated?: boolean },
): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`hold:${userId}`}))`);

  const abandoned = await tx
    .select({
      reason: orderStatusEvent.reason,
      age: sql<number>`extract(epoch FROM now() - ${orderStatusEvent.occurredAt})::int`,
    })
    .from(orderStatusEvent)
    .innerJoin(orders, eq(orders.id, orderStatusEvent.orderId))
    .where(
      and(
        eq(orders.userId, userId),
        gt(
          orderStatusEvent.occurredAt,
          sql`now() - make_interval(secs => ${ABANDON_WINDOW_SECONDS})`,
        ),
        or(
          // Refus et expiration : chaque échec a retenu du stock, relances comprises.
          eq(orderStatusEvent.toStatus, 'payment_failed'),
          and(
            eq(orderStatusEvent.fromStatus, 'pending_payment'),
            eq(orderStatusEvent.toStatus, 'cancelled'),
            eq(orderStatusEvent.actorType, 'customer'),
          ),
        ),
      ),
    );
  if (abandoned.length >= MAX_ABANDONED_ORDERS) {
    const oldest = Math.max(...abandoned.map((row) => row.age));
    throw new ApiError('order_paused', Math.max(1, ABANDON_WINDOW_SECONDS - oldest));
  }
  // La relance d'une commande expirée reste ouverte : seule une nouvelle attend.
  const recent = abandoned
    .filter((row) => row.reason === 'payment_window_expired')
    .map((row) => row.age);
  if (options.newOrder && recent.length > 0) {
    const left = EXPIRY_COOLDOWN_SECONDS - Math.min(...recent);
    if (left > 0) throw new ApiError('order_paused', left);
  }

  const open = await tx
    .select({ id: orders.id, currency: orders.currency, total: orders.totalAmount })
    .from(orders)
    .where(
      and(
        eq(orders.userId, userId),
        inArray(orders.status, ['pending_payment', 'payment_processing']),
        // Les devis négociés ne consomment pas les plafonds du libre-service.
        isNull(orders.quoteId),
      ),
    );
  if (open.length >= MAX_PENDING_ORDERS) throw new ApiError('pending_limit');
  const [held] = open.length
    ? await tx
        .select({ units: sql<number>`coalesce(sum(${orderLine.qty}), 0)::int` })
        .from(orderLine)
        .where(
          inArray(
            orderLine.orderId,
            open.map((order) => order.id),
          ),
        )
    : [{ units: 0 }];
  const amounts = open.map((order) => ({
    currency: order.currency,
    totalMinor: numericToMinor(order.total, order.currency),
  }));
  if (!options.negotiated && exceedsHeldCaps(held!.units + next.units, [...amounts, next])) {
    throw new ApiError('order_limit');
  }
}
