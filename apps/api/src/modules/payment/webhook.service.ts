// Seul chemin qui peut dire « payé » ou « remboursé » : un message signé du prestataire.
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import {
  appendOutboxEvent,
  notify,
  orderLine,
  orders,
  orderStatusEvent,
  payment,
  paymentEvent,
  refund,
  releaseCartStock,
  releaseCoupon,
  stockReservation,
  type Database,
  type Transaction,
} from '@fanours/db';
import {
  findTransition,
  ORDER_HOLD_SECONDS,
  PROCESSING_HOLD_SECONDS,
  type OrderStatus,
} from '@fanours/domain';
import { fromMinorUnits, numericToMinor } from '@fanours/pricing';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import { ComplianceService } from '../compliance/compliance.service.js';
import { CouponsService } from '../coupons/coupons.service.js';
import { StockService } from '../stock/stock.service.js';
import { InvoiceService } from './invoice.service.js';
import { providerFor, type PaymentProvider, type ProviderEvent } from './provider.js';
import { isStillSold } from './still-sold.js';

type OrderRow = typeof orders.$inferSelect;
type PaymentRow = typeof payment.$inferSelect;

/** Paiements qui ont encaissé. */
export const SETTLED = ['succeeded', 'partially_refunded', 'refunded', 'disputed'];

/** Vrai dès qu'un essai de la commande a encaissé : plus aucun débit ne doit s'ouvrir. */
export async function hasCollected(db: Database | Transaction, orderId: string): Promise<boolean> {
  const [found] = await db
    .select({ id: payment.id })
    .from(payment)
    .where(and(eq(payment.orderId, orderId), inArray(payment.status, SETTLED)))
    .limit(1);
  return found !== undefined;
}

/** Vrai pour le paiement qui a réglé la commande : le premier à avoir encaissé. */
export async function isOrderPayment(
  db: Database | Transaction,
  order: OrderRow,
  paymentId: string,
): Promise<boolean> {
  if (order.paidAt === null) return false;
  const [first] = await db
    .select({ id: payment.id })
    .from(payment)
    .where(and(eq(payment.orderId, order.id), inArray(payment.status, SETTLED)))
    .orderBy(asc(payment.paidAt))
    .limit(1);
  return first?.id === paymentId;
}

interface Context {
  readonly tx: Transaction;
  readonly provider: PaymentProvider;
  readonly event: ProviderEvent;
  readonly correlationId: string;
}

@Injectable()
export class WebhookService {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(StockService) private readonly stock: StockService,
    @Inject(InvoiceService) private readonly invoices: InvoiceService,
    @Inject(CouponsService) private readonly coupons: CouponsService,
  ) {}

  /**
   * Trace et effet dans une seule transaction : un échec n'écrit rien et le
   * prestataire réessaie ; un message déjà traité ne fait plus rien.
   */
  async receive(rawBody: string, header: string | undefined, correlationId: string) {
    const provider = providerFor(this.deps.config);
    if (!provider) throw new ApiError('not_found');
    const event = provider.verifyWebhook(rawBody, header);
    // Un message non authentifié n'est pas gardé : il prendrait la place du vrai.
    if (!event) throw new ApiError('unauthenticated');
    // Type non suivi : accusé de réception, sinon le prestataire réessaie sans fin.
    if (event === 'ignored') return { received: true as const, duplicate: false };
    return this.deps.db.transaction(async (tx) => {
      const [recorded] = await tx
        .insert(paymentEvent)
        .values({
          provider: provider.name,
          providerEventId: event.id,
          type: event.type,
          rawPayload: event,
          signatureValid: true,
        })
        .onConflictDoNothing()
        .returning({ id: paymentEvent.id });
      if (!recorded) return { received: true as const, duplicate: true };
      const context = { tx, provider, event, correlationId };
      const result = event.type.startsWith('refund.')
        ? await this.onRefund(context)
        : await this.onPayment(context);
      await tx
        .update(paymentEvent)
        .set({ processedAt: sql`now()`, processingResult: result })
        .where(eq(paymentEvent.id, recorded.id));
      if (result !== 'applied' && result !== 'ignored') {
        this.deps.logger.error(
          { correlation_id: correlationId, result, type: event.type },
          'payment.anomaly',
        );
      }
      return { received: true as const, duplicate: false };
    });
  }

  private async onPayment(context: Context): Promise<string> {
    const { tx, provider, event } = context;
    const [known] = await tx
      .select({ id: payment.id, orderId: payment.orderId })
      .from(payment)
      .where(
        and(
          eq(payment.provider, provider.name),
          eq(payment.providerPaymentId, event.data.reference),
        ),
      );
    // Refus sans trace : le prestataire réessaiera.
    if (!known) throw new ApiError('not_found');
    // Commande puis paiement : même ordre de verrouillage partout.
    const order = await this.lockOrder(tx, known.orderId);
    const [row] = await tx.select().from(payment).where(eq(payment.id, known.id)).for('update');
    if (!matches(event, row!.amount, row!.currency)) return 'amount_mismatch';
    if (event.type === 'payment.succeeded') return this.succeeded(context, order, row!);
    // Page abandonnée puis close, ou moyen différé refusé : la commande ne bouge pas.
    if (row!.status === 'expired' && event.type === 'payment.failed') {
      await this.setPayment(tx, row!.id, 'failed');
      return 'applied';
    }
    if (row!.status !== 'pending' && row!.status !== 'processing') return 'ignored';
    if (event.type === 'payment.processing') {
      await this.setPayment(tx, row!.id, 'processing');
      if (order.status === 'pending_payment') {
        await this.move(context, order, 'T02');
        await this.holdStock(context, order);
      }
      return 'applied';
    }
    await this.setPayment(tx, row!.id, 'failed');
    if (order.status !== 'pending_payment' && order.status !== 'payment_processing') {
      return 'applied';
    }
    await this.move(context, order, order.status === 'pending_payment' ? 'T04' : 'T04b');
    await releaseCartStock(tx, cartOf(order), context.correlationId);
    await releaseCoupon(tx, order.id);
    await notify(tx, order, 'payment_failed', `payment_failed:${row!.id}`, event.data.amountMinor);
    return 'applied';
  }

  private async succeeded(context: Context, found: OrderRow, row: PaymentRow): Promise<string> {
    let order = found;
    const { tx, provider, event, correlationId } = context;
    if (SETTLED.includes(row.status)) return 'ignored';
    const [other] = await tx
      .select({ id: payment.id })
      .from(payment)
      .where(
        and(
          eq(payment.orderId, order.id),
          ne(payment.id, row.id),
          inArray(payment.status, SETTLED),
        ),
      );
    await tx
      .update(payment)
      // Heure réelle sous verrou : now() daterait du début d'une transaction qui attend.
      .set({ status: 'succeeded', paidAt: sql`clock_timestamp()`, updatedAt: new Date() })
      .where(eq(payment.id, row.id));
    // L'argent est là mais la commande ne l'attend plus : la finance rembourse.
    if (other) return this.flag(context, order, 'duplicate_payment', row.id);
    // Confirmation après un refus ou une expiration : la commande est reprise si possible.
    if (order.status === 'payment_failed' && (await this.revive(context, order, row.id))) {
      order = { ...order, status: 'pending_payment' };
    }
    if (order.status !== 'pending_payment' && order.status !== 'payment_processing') {
      return this.flag(context, order, 'late_payment', row.id);
    }
    // Un autre essai encore ouvert ne doit plus pouvoir débiter.
    await tx
      .update(payment)
      .set({ status: 'expired', updatedAt: new Date() })
      .where(and(eq(payment.orderId, order.id), eq(payment.status, 'pending')));
    if (order.status === 'pending_payment') await this.move(context, order, 'T02');
    const short = await this.takeStock(context, order);
    await this.move(context, { ...order, status: 'payment_processing' }, 'T03');
    await this.invoices.issue(tx, order, {
      type: 'receipt',
      amountMinor: event.data.amountMinor,
      test: provider.isTest,
    });
    await notify(
      tx,
      order,
      'payment_succeeded',
      `payment_succeeded:${row.id}`,
      event.data.amountMinor,
    );
    await appendOutboxEvent(tx, {
      eventType: 'order.paid',
      aggregateType: 'order',
      aggregateId: order.id,
      payload: { number: order.number },
      correlationId,
      idempotencyKey: `order.paid:${order.id}`,
    });
    return short ? this.flag(context, order, 'stock_shortfall', row.id) : 'applied';
  }

  /**
   * Reprend le stock et le coupon rendus, puis rouvre la commande (T05). Faux si
   * elle ne peut plus être servie : rien n'est alors retenu.
   */
  private async revive(context: Context, order: OrderRow, paymentId: string): Promise<boolean> {
    const { tx, correlationId } = context;
    const compliance = new ComplianceService({ ...this.deps, db: tx });
    if (!(await isStillSold(compliance, tx, order, correlationId))) return false;
    const { couponCode } = order.snapshot as { couponCode: string | null };
    const lines = await tx
      .select()
      .from(orderLine)
      .where(eq(orderLine.orderId, order.id))
      .orderBy(asc(orderLine.variantId));
    try {
      // Point de reprise : un refus sur une ligne n'en laisse aucune retenue.
      await tx.transaction(async (savepoint) => {
        for (const line of lines) {
          const held = await this.stock.reserveIn(savepoint, {
            cartId: cartOf(order),
            userId: order.userId,
            variantId: line.variantId,
            quantity: line.qty,
            idempotencyKey: `${order.id}:${line.variantId}:late:${paymentId}`,
            correlationId,
            ttlSeconds: ORDER_HOLD_SECONDS,
            ordered: true,
          });
          if (!held.reserved) throw new ApiError('conflict');
        }
        if (couponCode) await this.coupons.reclaim(savepoint, order.id);
      });
    } catch (error) {
      if (error instanceof ApiError) return false;
      throw error;
    }
    await this.move(context, order, 'T05');
    return true;
  }

  /** Argent à traiter à la main : trace durable pour la finance. */
  private async flag(
    { tx, event, correlationId }: Context,
    order: OrderRow,
    result: 'duplicate_payment' | 'late_payment' | 'stock_shortfall' | 'refund_failed',
    paymentId: string,
  ): Promise<string> {
    const { reference, amountMinor, currency } = event.data;
    await appendOutboxEvent(tx, {
      eventType: 'payment.anomaly',
      aggregateType: 'order',
      aggregateId: order.id,
      payload: { result, orderId: order.id, paymentId, reference, amountMinor, currency },
      correlationId,
      idempotencyKey: `payment.anomaly:${reference}:${result}`,
    });
    return result;
  }

  /** Paiement en cours : le stock reste retenu au-delà du délai d'une commande impayée. */
  private async holdStock({ tx }: Context, order: OrderRow): Promise<void> {
    await tx
      .update(stockReservation)
      .set({ expiresAt: sql`now() + make_interval(secs => ${PROCESSING_HOLD_SECONDS})` })
      .where(and(eq(stockReservation.cartId, cartOf(order)), eq(stockReservation.state, 'held')));
  }

  /** La marchandise payée sort du stock. Renvoie vrai si une ligne manque. */
  private async takeStock(context: Context, order: OrderRow): Promise<boolean> {
    const { tx, correlationId } = context;
    await this.holdStock(context, order);
    const cartId = cartOf(order);
    const held = await tx
      .select()
      .from(stockReservation)
      .where(and(eq(stockReservation.cartId, cartId), eq(stockReservation.state, 'held')))
      .orderBy(asc(stockReservation.variantId), asc(stockReservation.id));
    // Quantité sortie par variante, moins ce que la commande attend.
    const left = new Map<string, number>();
    const add = (variantId: string, quantity: number) =>
      left.set(variantId, (left.get(variantId) ?? 0) + quantity);
    for (const reservation of held) {
      if (await this.stock.convertIn(tx, reservation.id, cartId, correlationId)) {
        add(reservation.variantId, reservation.qty);
      }
    }
    const lines = await tx
      .select({ variantId: orderLine.variantId, qty: orderLine.qty })
      .from(orderLine)
      .where(eq(orderLine.orderId, order.id));
    for (const line of lines) add(line.variantId, -line.qty);
    return [...left.values()].some((quantity) => quantity < 0);
  }

  private async onRefund(context: Context): Promise<string> {
    const { tx, provider, event } = context;
    const [known] = await tx
      .select({ id: refund.id, paymentId: payment.id, orderId: payment.orderId })
      .from(refund)
      .innerJoin(payment, eq(payment.id, refund.paymentId))
      .where(
        and(eq(payment.provider, provider.name), eq(refund.providerRefundId, event.data.reference)),
      );
    if (!known) throw new ApiError('not_found');
    const order = await this.lockOrder(tx, known.orderId);
    const [paid] = await tx
      .select()
      .from(payment)
      .where(eq(payment.id, known.paymentId))
      .for('update');
    const [row] = await tx.select().from(refund).where(eq(refund.id, known.id)).for('update');
    const failing = event.type === 'refund.failed';
    // Un échec peut suivre la confirmation : l'argent est revenu, tout se recalcule.
    const reversed = row!.status === 'succeeded' && failing;
    if (row!.status !== 'pending' && !reversed) return 'ignored';
    if (!matches(event, row!.amount, row!.currency)) return 'amount_mismatch';
    await tx
      .update(refund)
      .set({ status: failing ? 'failed' : 'succeeded', updatedAt: new Date() })
      .where(eq(refund.id, row!.id));
    if (failing) {
      // L'avoir déjà émis reste : aucun document ne se supprime.
      if (reversed) await this.balance(context, order, paid!, true);
      return this.flag(context, order, 'refund_failed', paid!.id);
    }

    await this.balance(context, order, paid!, false);
    await this.invoices.issue(tx, order, {
      type: 'credit_note',
      amountMinor: event.data.amountMinor,
      refundId: row!.id,
      test: provider.isTest,
    });
    await notify(
      tx,
      order,
      'refund_succeeded',
      `refund_succeeded:${row!.id}`,
      event.data.amountMinor,
    );
    return 'applied';
  }

  /**
   * Le total remboursé se recalcule depuis les remboursements confirmés, puis le
   * paiement et la commande suivent. Le montant d'origine ne change jamais.
   */
  private async balance(
    context: Context,
    order: OrderRow,
    paid: PaymentRow,
    reversed: boolean,
  ): Promise<void> {
    const { tx } = context;
    const [sum] = await tx
      .select({ total: sql<string>`coalesce(sum(${refund.amount}), 0)::text` })
      .from(refund)
      .where(and(eq(refund.paymentId, paid.id), eq(refund.status, 'succeeded')));
    const refunded = numericToMinor(sum!.total, paid.currency);
    const full = refunded >= numericToMinor(paid.amount, paid.currency);
    const partly = full ? 'refunded' : 'partially_refunded';
    await this.setPayment(tx, paid.id, refunded === 0 ? 'succeeded' : partly);
    // Rembourser un paiement en trop ou tardif ne change pas le solde de la commande.
    if (!(await isOrderPayment(tx, order, paid.id))) return;
    await tx
      .update(orders)
      .set({ refundedAmount: fromMinorUnits(refunded, order.currency), updatedAt: new Date() })
      .where(eq(orders.id, order.id));
    const { status } = order;
    let next: string | null = null;
    if (!reversed) {
      if (status === 'refund_pending') next = full ? 'T29' : 'T28';
      else if (status === 'partially_refunded' && full) next = 'T30';
    } else if (refunded === 0) {
      if (status === 'partially_refunded') next = 'T35';
      else if (status === 'refunded') next = 'T36';
    } else if (status === 'refunded') next = 'T31b';
    if (next !== null) await this.move(context, order, next);
  }

  private async lockOrder(tx: Transaction, id: string): Promise<OrderRow> {
    const [order] = await tx.select().from(orders).where(eq(orders.id, id)).for('update');
    return order!;
  }

  private async setPayment(tx: Transaction, id: string, status: string): Promise<void> {
    await tx.update(payment).set({ status, updatedAt: new Date() }).where(eq(payment.id, id));
  }

  /** Transition codifiée, avec sa trace. La commande est déjà verrouillée. */
  private async move(
    { tx, correlationId }: Context,
    order: Pick<OrderRow, 'id' | 'status'>,
    transitionId: string,
  ): Promise<void> {
    const transition = findTransition(transitionId);
    if (transition.from !== (order.status as OrderStatus)) throw new ApiError('conflict');
    await tx
      .update(orders)
      .set({
        status: transition.to,
        updatedAt: new Date(),
        ...(transition.to === 'paid' ? { paidAt: sql`now()` } : {}),
      })
      .where(eq(orders.id, order.id));
    await tx.insert(orderStatusEvent).values({
      orderId: order.id,
      fromStatus: transition.from,
      toStatus: transition.to,
      actorType: 'provider',
      correlationId,
    });
  }
}

const cartOf = (order: OrderRow) => (order.snapshot as { cartId: string }).cartId;

const matches = (event: ProviderEvent, amount: string, currency: string) =>
  event.data.currency === currency && event.data.amountMinor === numericToMinor(amount, currency);
