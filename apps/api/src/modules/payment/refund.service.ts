// Remboursement : demandé par la finance, approuvé par une seconde personne,
// confirmé par le prestataire. Le total ne dépasse jamais l'encaissé.
import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import {
  orders,
  orderStatusEvent,
  payment,
  refund,
  type Database,
  type Transaction,
  notify,
} from '@fanours/db';
import { allowedTransitions, type OrderStatus } from '@fanours/domain';
import { fromMinorUnits, numericToMinor } from '@fanours/pricing';
import { z } from 'zod';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import type { SessionContext } from '../auth/sessions.js';
import { ApprovalService } from '../rbac/approval.service.js';
import { PaymentService } from './payment.service.js';
import { providerFor } from './provider.js';
import { isOrderPayment, SETTLED } from './webhook.service.js';

export const refundInput = z.strictObject({
  amountMinor: z.number().int().positive(),
  reason: z.string().trim().min(3).max(500),
  /** Obligatoire si la commande a encaissé deux fois. */
  paymentId: z.uuid().optional(),
});

const stored = z.object({
  orderId: z.uuid(),
  paymentId: z.uuid(),
  amountMinor: z.number().int().positive(),
  currency: z.string(),
  reason: z.string(),
  /** Deux remboursements identiques et successifs restent deux demandes. */
  sequence: z.number().int(),
});

@Injectable()
export class RefundService {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(ApprovalService) private readonly approvals: ApprovalService,
    @Inject(PaymentService) private readonly payments: PaymentService,
  ) {}

  async request(
    actor: SessionContext,
    orderId: string,
    input: z.infer<typeof refundInput>,
    correlationId: string,
  ) {
    if (input.paymentId === undefined) {
      const collected = await this.deps.db
        .select({ id: payment.id })
        .from(payment)
        .where(and(eq(payment.orderId, orderId), inArray(payment.status, SETTLED)))
        .limit(2);
      // Deux encaissements : la finance dit lequel rendre.
      if (collected.length > 1) throw new ApiError('validation_failed');
    }
    const rows = await this.deps.db
      .select()
      .from(payment)
      .where(
        and(
          eq(payment.orderId, orderId),
          inArray(payment.status, ['succeeded', 'partially_refunded']),
          input.paymentId === undefined ? undefined : eq(payment.id, input.paymentId),
        ),
      )
      .orderBy(asc(payment.paidAt));
    const [paid] = rows;
    if (!paid) throw new ApiError('conflict');
    const { already, count } = await this.engaged(this.deps.db, paid.id, paid.currency);
    if (input.amountMinor > numericToMinor(paid.amount, paid.currency) - already) {
      throw new ApiError('conflict');
    }
    return this.approvals.request(
      actor,
      {
        kind: 'refund',
        payload: {
          orderId,
          paymentId: paid.id,
          amountMinor: input.amountMinor,
          currency: paid.currency,
          reason: input.reason,
          sequence: count,
        },
      },
      correlationId,
      { amount: fromMinorUnits(input.amountMinor, paid.currency), currency: paid.currency },
    );
  }

  async approve(actor: SessionContext, approvalId: string, correlationId: string) {
    const { id } = await this.approvals.get('refund', approvalId);
    await this.approvals.approve(actor, id, correlationId);
    return { id };
  }

  /** Consomme l'approbation, enregistre le remboursement, puis le transmet. */
  async execute(actor: SessionContext, approvalId: string, correlationId: string) {
    const found = await this.approvals.get('refund', approvalId);
    const change = stored.parse(found.payload);
    const money = {
      amount: fromMinorUnits(change.amountMinor, change.currency),
      currency: change.currency,
    };
    const id = randomUUID();
    await this.approvals.execute(
      actor,
      found.id,
      { kind: 'refund', payload: found.payload as Record<string, unknown>, money },
      `refund:${id}`,
      correlationId,
      async (tx) => {
        // Commande puis paiement : même ordre de verrouillage que le webhook.
        const [order] = await tx
          .select()
          .from(orders)
          .where(eq(orders.id, change.orderId))
          .for('update');
        const [paid] = await tx
          .select()
          .from(payment)
          .where(eq(payment.id, change.paymentId))
          .for('update');
        if (!order || !paid || paid.orderId !== order.id) throw new ApiError('conflict');
        const { already } = await this.engaged(tx, paid.id, paid.currency);
        if (change.amountMinor > numericToMinor(paid.amount, paid.currency) - already) {
          throw new ApiError('conflict');
        }
        await tx.insert(refund).values({
          id,
          paymentId: paid.id,
          approvalId: found.id,
          amount: money.amount,
          currency: money.currency,
          reason: change.reason,
          requestedBy: found.requestedBy,
          approvedBy: found.approvedBy,
          idempotencyKey: found.id,
        });
        // Rendre un paiement en double ou tardif ne change pas l'état de la commande.
        if (await isOrderPayment(tx, order, paid.id)) {
          await this.markPending(tx, order, actor.userId, correlationId);
        }
        await notify(tx, order, 'refund_initiated', `refund_initiated:${id}`, change.amountMinor);
      },
    );
    await this.send(id, correlationId);
    return { id };
  }

  /**
   * Transmet au prestataire. Rejouable tant que le remboursement attend : la clé
   * d'idempotence est son identifiant.
   */
  async send(refundId: string, correlationId: string): Promise<void> {
    const provider = providerFor(this.deps.config);
    if (!provider) throw new ApiError('upstream_unavailable');
    const [found] = await this.deps.db
      .select({ refund, payment })
      .from(refund)
      .innerJoin(payment, eq(payment.id, refund.paymentId))
      .where(eq(refund.id, refundId));
    if (!found) throw new ApiError('not_found');
    if (found.refund.status !== 'pending' || found.payment.provider !== provider.name) {
      throw new ApiError('conflict');
    }
    const amountMinor = numericToMinor(found.refund.amount, found.refund.currency);
    const { reference } = await provider.refund({
      paymentReference: found.payment.providerPaymentId!,
      idempotencyKey: refundId,
      amountMinor,
      currency: found.refund.currency,
    });
    await this.deps.db
      .update(refund)
      .set({ providerRefundId: reference, updatedAt: new Date() })
      .where(eq(refund.id, refundId));
    // Le bac à sable confirme aussitôt, par un message signé comme les autres.
    if (provider.isSandbox) {
      await this.payments.emit(
        {
          id: `sbx_evt_${refundId}`,
          type: 'refund.succeeded',
          data: { reference, amountMinor, currency: found.refund.currency },
        },
        correlationId,
      );
    }
  }

  /** Montant remboursé ou en cours, et nombre de remboursements déjà saisis. */
  private async engaged(db: Database | Transaction, paymentId: string, currency: string) {
    const [row] = await db
      .select({
        total: sql<string>`coalesce(sum(${refund.amount}) FILTER (WHERE ${refund.status} IN ('pending', 'succeeded')), 0)::text`,
        count: sql<number>`count(*)::int`,
      })
      .from(refund)
      .where(eq(refund.paymentId, paymentId));
    return { already: numericToMinor(row!.total, currency), count: row!.count };
  }

  private async markPending(
    tx: Transaction,
    order: typeof orders.$inferSelect,
    actorId: string,
    correlationId: string,
  ): Promise<void> {
    const next = allowedTransitions(order.status as OrderStatus, 'finance_manager').find(
      (transition) => transition.to === 'refund_pending',
    );
    // Partiellement remboursée ou en échec de paiement : le statut ne bouge pas.
    if (!next) return;
    await tx
      .update(orders)
      .set({ status: next.to, updatedAt: new Date() })
      .where(eq(orders.id, order.id));
    await tx.insert(orderStatusEvent).values({
      orderId: order.id,
      fromStatus: order.status,
      toStatus: next.to,
      actorType: 'admin',
      actorId,
      correlationId,
    });
  }
}
