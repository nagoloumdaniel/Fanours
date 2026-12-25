// Sortie d'une réservation et échéances, partagées par l'API et le worker.
import { and, asc, eq, gt, lte, sql } from 'drizzle-orm';
import type { Database, Transaction } from './client.js';
import { appendOutboxEvent } from './outbox.js';
import { inventoryItem, inventoryMovement, stockReservation } from './schema-commerce.js';

export type Reservation = typeof stockReservation.$inferSelect;
export type ReservationEnd = 'released' | 'expired' | 'converted';

/**
 * Ordre de verrouillage constant : la ligne d'inventaire d'abord, la
 * réservation ensuite. C'est ce verrou qui empêche la survente.
 */
export function lockInventory(tx: Transaction, variantId: string) {
  return tx
    .select()
    .from(inventoryItem)
    .where(eq(inventoryItem.variantId, variantId))
    .orderBy(asc(inventoryItem.id))
    .for('update');
}

export async function moveStock(
  tx: Transaction,
  itemId: string,
  delta: { reserved: number; onHand?: number },
  kind: 'reserve' | 'release' | 'out',
  qty: number,
  reservationId: string,
): Promise<void> {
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

export function publishStockEvent(
  tx: Transaction,
  eventType: string,
  row: Reservation,
  correlationId: string,
): Promise<void> {
  return appendOutboxEvent(tx, {
    eventType,
    aggregateType: 'variant',
    aggregateId: row.variantId,
    payload: { reservationId: row.id, quantity: row.qty },
    correlationId,
    idempotencyKey: `${eventType}:${row.id}`,
  });
}

/** La mise à jour conditionnelle garantit qu'une réservation ne se solde qu'une fois. */
export async function finishReservation(
  tx: Transaction,
  row: Reservation,
  state: ReservationEnd,
  correlationId: string,
): Promise<boolean> {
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
  await moveStock(
    tx,
    item!.id,
    { reserved: -row.qty, onHand: sold ? -row.qty : 0 },
    sold ? 'out' : 'release',
    sold ? -row.qty : row.qty,
    row.id,
  );
  await publishStockEvent(tx, sold ? 'stock.converted' : 'stock.released', row, correlationId);
  return true;
}

/** L'appelant détient déjà le verrou d'inventaire de la variante. */
export async function expireHeld(
  tx: Transaction,
  variantId: string,
  correlationId: string,
): Promise<number> {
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
  for (const row of due) await finishReservation(tx, row, 'expired', correlationId);
  return due.length;
}

/** Une transaction par variante : un échec n'annule pas les autres. */
export async function expireReservations(
  database: Database,
  correlationId: string,
): Promise<number> {
  const due = await database
    .selectDistinct({ variantId: stockReservation.variantId })
    .from(stockReservation)
    .where(and(eq(stockReservation.state, 'held'), lte(stockReservation.expiresAt, sql`now()`)));
  let total = 0;
  for (const { variantId } of due) {
    total += await database.transaction(async (tx) => {
      await lockInventory(tx, variantId);
      return expireHeld(tx, variantId, correlationId);
    });
  }
  return total;
}
