// Ouvrir un paiement, relancer une commande échouée, simuler le prestataire.
import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, sql } from 'drizzle-orm';
import {
  appendOutboxEvent,
  orderLine,
  orders,
  orderStatusEvent,
  payment,
  refund,
  type Database,
  type Transaction,
} from '@fanours/db';
import type { Locale } from '@fanours/i18n';
import { ORDER_HOLD_SECONDS, RETRY_WINDOW_SECONDS, type OrderStatus } from '@fanours/domain';
import { numericToMinor } from '@fanours/pricing';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import { assertCanHold } from '../checkout/hold-limits.js';
import { ComplianceService } from '../compliance/compliance.service.js';
import { CouponsService } from '../coupons/coupons.service.js';
import { StockService } from '../stock/stock.service.js';
import { closeAbandonedPages } from './pages.js';
import { providerFor, sign, type PaymentProvider, type ProviderEvent } from './provider.js';
import { isStillSold } from './still-sold.js';
import { hasCollected, WebhookService } from './webhook.service.js';

export type SandboxOutcome = 'succeed' | 'fail' | 'processing';

type OrderRow = typeof orders.$inferSelect;

@Injectable()
export class PaymentService {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(StockService) private readonly stock: StockService,
    @Inject(CouponsService) private readonly coupons: CouponsService,
    @Inject(WebhookService) private readonly webhooks: WebhookService,
    @Inject(ComplianceService) private readonly compliance: ComplianceService,
  ) {}

  private provider(): PaymentProvider {
    const provider = providerFor(this.deps.config);
    if (!provider) throw new ApiError('upstream_unavailable');
    return provider;
  }

  /** Un seul essai ouvert par commande : un double clic rend le même. */
  async initiate(userId: string, orderId: string, correlationId: string, locale?: Locale) {
    const provider = this.provider();
    await this.assertStillSold(userId, orderId, correlationId);
    const { id, reference } = await this.deps.db.transaction(async (tx) => {
      const order = await this.lockOwn(tx, userId, orderId);
      // Sous verrou : une confirmation a pu arriver depuis le premier contrôle.
      await this.assertNothingCollected(tx, orderId);
      if (order.status !== 'pending_payment' || expired(order)) throw new ApiError('conflict');
      const [open] = await tx
        .select()
        .from(payment)
        .where(
          and(
            eq(payment.orderId, orderId),
            eq(payment.status, 'pending'),
            // Un essai laissé par un autre prestataire ne se reprend pas.
            eq(payment.provider, provider.name),
          ),
        );
      if (open) return { id: open.id, reference: open.providerPaymentId! };
      // Un essai abandonné mais déjà payé attend son message : pas de second débit.
      if (await closeAbandonedPages(tx, provider, orderId)) throw new ApiError('payment_received');
      return this.create(tx, provider, order, locale);
    });
    // Hors transaction : l'adresse se lit chez le prestataire.
    const where = await provider.checkout(id, reference, orderId);
    return { paymentId: id, ...where, sandbox: provider.isSandbox };
  }

  private async create(
    tx: Transaction,
    provider: PaymentProvider,
    order: OrderRow,
    locale: Locale | undefined,
  ) {
    const [made] = await tx
      .select({ n: count() })
      .from(payment)
      .where(eq(payment.orderId, order.id));
    const idempotencyKey = `${order.id}:${made!.n + 1}`;
    const { reference } = await provider.createPayment({
      idempotencyKey,
      amountMinor: numericToMinor(order.totalAmount, order.currency),
      currency: order.currency,
      orderId: order.id,
      orderNumber: order.number,
      payBy: new Date(order.placedAt!.getTime() + ORDER_HOLD_SECONDS * 1000),
      locale,
    });
    const [created] = await tx
      .insert(payment)
      .values({
        orderId: order.id,
        provider: provider.name,
        providerPaymentId: reference,
        method: provider.isSandbox ? 'sandbox' : 'card',
        currency: order.currency,
        amount: order.totalAmount,
        idempotencyKey,
      })
      .returning({ id: payment.id });
    return { id: created!.id, reference };
  }

  /**
   * Le pays ou un article peut être suspendu après la commande : aucun paiement
   * ne s'ouvre sans la même conformité qu'à la commande. Hors transaction, pour
   * que les alertes de règles restent écrites après un refus.
   */
  private async assertStillSold(userId: string, orderId: string, correlationId: string) {
    const { db } = this.deps;
    const [order] = await db
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.userId, userId)));
    if (!order) throw new ApiError('not_found');
    await this.assertNothingCollected(db, orderId);
    if (!(await isStillSold(this.compliance, db, order, correlationId))) {
      throw new ApiError('order_unavailable');
    }
  }

  private async assertNothingCollected(db: Database | Transaction, orderId: string) {
    if (await hasCollected(db, orderId)) throw new ApiError('payment_received');
  }

  /** Ce que le serveur sait : seule source de « payé » pour le site. */
  async status(userId: string, orderId: string) {
    const { db } = this.deps;
    const [order] = await db
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.userId, userId)));
    if (!order) throw new ApiError('not_found');
    const [last] = await db
      .select()
      .from(payment)
      .where(eq(payment.orderId, orderId))
      .orderBy(desc(payment.createdAt))
      .limit(1);
    const refunds = await db
      .select({ refund })
      .from(refund)
      .innerJoin(payment, eq(payment.id, refund.paymentId))
      .where(eq(payment.orderId, orderId))
      .orderBy(asc(refund.createdAt));
    const collected = await hasCollected(db, orderId);
    return {
      orderId,
      orderNumber: order.number,
      orderStatus: order.status as OrderStatus,
      currency: order.currency,
      totalMinor: numericToMinor(order.totalAmount, order.currency),
      refundedMinor: numericToMinor(order.refundedAmount, order.currency),
      sandbox: providerFor(this.deps.config)?.isSandbox ?? false,
      testMode: providerFor(this.deps.config)?.isTest ?? false,
      payable: !collected && order.status === 'pending_payment' && !expired(order),
      retryable: !collected && order.status === 'payment_failed' && retryable(order),
      payment: last
        ? {
            id: last.id,
            status: last.status as 'pending',
            amountMinor: numericToMinor(last.amount, last.currency),
            createdAt: last.createdAt.toISOString(),
          }
        : null,
      refunds: refunds.map(({ refund: row }) => ({
        status: row.status as 'pending',
        amountMinor: numericToMinor(row.amount, row.currency),
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  /** T05 : le stock et le coupon sont repris, aux prix figés de la commande. */
  async retry(userId: string, orderId: string, correlationId: string) {
    await this.assertStillSold(userId, orderId, correlationId);
    await this.deps.db.transaction(async (tx) => {
      const order = await this.lockOwn(tx, userId, orderId);
      await this.assertNothingCollected(tx, orderId);
      if (order.status !== 'payment_failed' || !retryable(order)) throw new ApiError('conflict');
      const [attempts] = await tx
        .select({ n: count() })
        .from(orderStatusEvent)
        .where(
          and(
            eq(orderStatusEvent.orderId, orderId),
            eq(orderStatusEvent.toStatus, 'payment_failed'),
          ),
        );
      const { cartId, couponCode } = order.snapshot as {
        cartId: string;
        couponCode: string | null;
      };
      const lines = await tx.select().from(orderLine).where(eq(orderLine.orderId, orderId));
      await assertCanHold(
        tx,
        userId,
        {
          currency: order.currency,
          totalMinor: numericToMinor(order.totalAmount, order.currency),
          units: lines.reduce((units, line) => units + line.qty, 0),
        },
        { newOrder: false, negotiated: order.quoteId !== null },
      );
      for (const line of lines.sort((a, b) => a.variantId.localeCompare(b.variantId))) {
        const held = await this.stock.reserveIn(tx, {
          cartId,
          userId,
          variantId: line.variantId,
          quantity: line.qty,
          idempotencyKey: `${orderId}:${line.variantId}:${attempts!.n}`,
          correlationId,
          ttlSeconds: ORDER_HOLD_SECONDS,
          ordered: true,
        });
        if (!held.reserved) throw new ApiError('conflict');
      }
      if (couponCode) await this.coupons.reclaim(tx, orderId);
      await tx
        .update(orders)
        .set({ status: 'pending_payment', placedAt: sql`now()`, updatedAt: new Date() })
        .where(eq(orders.id, orderId));
      await tx.insert(orderStatusEvent).values({
        orderId,
        fromStatus: 'payment_failed',
        toStatus: 'pending_payment',
        actorType: 'customer',
        actorId: userId,
        correlationId,
      });
      await appendOutboxEvent(tx, {
        eventType: 'order.payment_retried',
        aggregateType: 'order',
        aggregateId: orderId,
        payload: {},
        correlationId,
        idempotencyKey: `order.payment_retried:${orderId}:${attempts!.n}`,
      });
    });
    return this.status(userId, orderId);
  }

  /** Page du bac à sable : le choix de l'acheteur revient comme un webhook signé. */
  async simulate(
    userId: string,
    paymentId: string,
    outcome: SandboxOutcome,
    correlationId: string,
  ) {
    const provider = providerFor(this.deps.config);
    if (!provider?.isSandbox) throw new ApiError('not_found');
    const found = await this.sandboxPayment(userId, paymentId);
    if (found.status !== 'pending' && found.status !== 'processing') {
      throw new ApiError('conflict');
    }
    const type = {
      succeed: 'payment.succeeded',
      fail: 'payment.failed',
      processing: 'payment.processing',
    } as const;
    await this.emit(
      {
        id: `sbx_evt_${randomUUID()}`,
        type: type[outcome],
        data: {
          reference: found.reference,
          amountMinor: found.amountMinor,
          currency: found.currency,
        },
      },
      correlationId,
    );
    return this.status(userId, found.orderId);
  }

  async sandboxPayment(userId: string, paymentId: string) {
    if (!providerFor(this.deps.config)?.isSandbox) throw new ApiError('not_found');
    const [found] = await this.deps.db
      .select({ payment, orderNumber: orders.number })
      .from(payment)
      .innerJoin(orders, eq(orders.id, payment.orderId))
      .where(and(eq(payment.id, paymentId), eq(orders.userId, userId)));
    if (!found) throw new ApiError('not_found');
    return {
      id: paymentId,
      orderId: found.payment.orderId,
      orderNumber: found.orderNumber,
      status: found.payment.status,
      reference: found.payment.providerPaymentId!,
      currency: found.payment.currency,
      amountMinor: numericToMinor(found.payment.amount, found.payment.currency),
    };
  }

  /** Signe puis livre par le même chemin que le vrai webhook. */
  async emit(event: ProviderEvent, correlationId: string): Promise<void> {
    const body = JSON.stringify(event);
    const header = sign(this.deps.config.paymentWebhookSecret, body, Math.floor(Date.now() / 1000));
    await this.webhooks.receive(body, header, correlationId);
  }

  /** La commande d'un autre compte n'existe pas. */
  private async lockOwn(tx: Transaction, userId: string, orderId: string): Promise<OrderRow> {
    const [order] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
      .for('update');
    if (!order) throw new ApiError('not_found');
    return order;
  }
}

const olderThan = (date: Date | null, seconds: number) =>
  date === null || date.getTime() + seconds * 1000 <= Date.now();
const expired = (order: OrderRow) => olderThan(order.placedAt, ORDER_HOLD_SECONDS);
const retryable = (order: OrderRow) => !olderThan(order.createdAt, RETRY_WINDOW_SECONDS);
