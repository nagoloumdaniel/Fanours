// Retours et litiges d'une commande. Le périmètre de l'acheteur est dans la requête.
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, ne, not, sql } from 'drizzle-orm';
import {
  appendOutboxEvent,
  dispute,
  disputeMessage,
  emailUser,
  orderLine,
  orders,
  payment,
  refund,
  returnItem,
  returnRequest,
  type Database,
  type Transaction,
} from '@fanours/db';
import {
  RETURN_TRANSITIONS,
  type DisputeCategory,
  type ReturnStatus,
  type SupportTeam,
} from '@fanours/domain';
import { numericToMinor } from '@fanours/pricing';
import type { z } from 'zod';
import type { TriggerId } from '@fanours/domain';
import { writeAudit } from '../../common/audit.js';
import { assertNotOwn } from '../../common/own-order.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import type { SessionContext } from '../auth/sessions.js';
import { RbacService } from '../rbac/rbac.service.js';
import { paidValues } from '../shipment/dossier.js';
import type * as contract from './contracts.js';

const RETURNABLE = ['delivered', 'completed', 'disputed'];
/** Aussi le plafond par commande : la vue d'une commande n'est jamais tronquée. */
const PAGE_SIZE = 50;
/** Par côté : un acheteur bavard n'empêche pas l'équipe de répondre. */
const MAX_MESSAGES = 100;

@Injectable()
export class ReturnsService {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(RbacService) private readonly rbac: RbacService,
  ) {}

  async request(
    userId: string,
    orderId: string,
    input: z.infer<typeof contract.returnBody>,
    correlationId: string,
  ): Promise<{ id: string }> {
    return this.deps.db.transaction(async (tx) => {
      // Verrou : deux demandes simultanées ne dépassent pas la quantité commandée.
      const order = await this.owned(tx, orderId, userId, true);
      if (!RETURNABLE.includes(order.status)) throw new ApiError('conflict');
      const asked = await tx.$count(returnRequest, eq(returnRequest.orderId, orderId));
      if (asked >= PAGE_SIZE) throw new ApiError('conflict');
      const lines = await tx.select().from(orderLine).where(eq(orderLine.orderId, orderId));
      const taken = await tx
        .select({
          line: returnItem.orderLineId,
          quantity: sql<number>`sum(${returnItem.quantity})::int`,
        })
        .from(returnItem)
        .innerJoin(returnRequest, eq(returnRequest.id, returnItem.returnId))
        .where(and(eq(returnRequest.orderId, orderId), ne(returnRequest.status, 'rejected')))
        .groupBy(returnItem.orderLineId);
      for (const item of input.items) {
        const line = lines.find((candidate) => candidate.id === item.orderLineId);
        if (!line) throw new ApiError('not_found');
        const already = taken.find((row) => row.line === line.id)?.quantity ?? 0;
        if (already + item.quantity > line.qty) throw new ApiError('conflict');
      }
      const [created] = await tx
        .insert(returnRequest)
        .values({ orderId, reason: input.reason })
        .returning({ id: returnRequest.id });
      const id = created!.id;
      await tx.insert(returnItem).values(input.items.map((item) => ({ returnId: id, ...item })));
      await this.publish(tx, 'return.requested', 'return_request', id, orderId, correlationId);
      return { id };
    });
  }

  /** Décision de l'équipe. « Remboursé » ne s'écrit que si l'argent est reparti. */
  async move(
    actor: SessionContext,
    id: string,
    input: z.infer<typeof contract.returnMove>,
    correlationId: string,
  ): Promise<void> {
    const granted = await this.rbac.permissionsOf(actor);
    const needed = input.status === 'refunded' ? 'refund:approve' : 'order:update';
    if (!granted.has(needed)) throw new ApiError('forbidden');
    if (input.status === 'rejected' && !input.note) throw new ApiError('validation_failed');
    const refundId = input.status === 'refunded' ? input.refundId : undefined;
    if (input.status === 'refunded' && !refundId) throw new ApiError('validation_failed');
    await this.deps.db.transaction(async (tx) => {
      const [found] = await tx
        .select()
        .from(returnRequest)
        .where(eq(returnRequest.id, id))
        .for('update');
      if (!found) throw new ApiError('not_found');
      await this.assertOthers(tx, actor.userId, found.orderId);
      if (!RETURN_TRANSITIONS[found.status as ReturnStatus].includes(input.status)) {
        throw new ApiError('conflict');
      }
      if (refundId) await this.assertRefunds(tx, found, refundId);
      await tx
        .update(returnRequest)
        .set({
          status: input.status,
          note: input.note ?? found.note,
          decidedBy: actor.userId,
          ...(refundId ? { refundId } : {}),
          updatedAt: new Date(),
        })
        .where(eq(returnRequest.id, id));
      await this.tell(tx, found.orderId, 'return_updated', `${id}:${input.status}`);
      await writeAudit(tx, {
        action: 'return.moved',
        objectType: 'return_request',
        objectId: id,
        actorId: actor.userId,
        correlationId,
        metadata: { from: found.status, to: input.status, refundId },
      });
    });
  }

  async open(
    userId: string,
    orderId: string,
    input: z.infer<typeof contract.disputeBody>,
    correlationId: string,
  ): Promise<{ id: string }> {
    return this.deps.db.transaction(async (tx) => {
      await this.owned(tx, orderId, userId, true);
      const opened = await tx.$count(dispute, eq(dispute.orderId, orderId));
      if (opened >= PAGE_SIZE) throw new ApiError('conflict');
      const [created] = await tx
        .insert(dispute)
        .values({ orderId, category: input.category })
        .onConflictDoNothing()
        .returning({ id: dispute.id });
      if (!created) throw new ApiError('conflict');
      await tx
        .insert(disputeMessage)
        .values({ disputeId: created.id, authorId: userId, body: input.body });
      await this.publish(tx, 'dispute.opened', 'dispute', created.id, orderId, correlationId);
      return created;
    });
  }

  /** `buyer` : la personne propriétaire de la commande ; sinon l'équipe. */
  async message(
    authorId: string,
    id: string,
    input: { body: string; internal?: boolean },
    side: 'buyer' | 'team',
    correlationId: string,
  ): Promise<{ id: string }> {
    return this.deps.db.transaction(async (tx) => {
      const found = await this.find(tx, id);
      if (side === 'buyer') await this.owned(tx, found.orderId, authorId);
      else await this.assertOthers(tx, authorId, found.orderId);
      const internal = side === 'team' && input.internal === true;
      if (found.status === 'closed' && !internal) throw new ApiError('conflict');
      const [order] = await tx
        .select({ buyerId: orders.userId })
        .from(orders)
        .where(eq(orders.id, found.orderId));
      const fromBuyer = eq(disputeMessage.authorId, order!.buyerId);
      const count = await tx.$count(
        disputeMessage,
        and(eq(disputeMessage.disputeId, id), side === 'buyer' ? fromBuyer : not(fromBuyer)),
      );
      if (count >= MAX_MESSAGES) throw new ApiError('conflict');
      const [written] = await tx
        .insert(disputeMessage)
        .values({ disputeId: id, authorId, body: input.body, internal })
        .returning({ id: disputeMessage.id });
      if (side === 'team') {
        await writeAudit(tx, {
          action: 'dispute.replied',
          objectType: 'dispute',
          objectId: id,
          actorId: authorId,
          correlationId,
          metadata: { internal },
        });
      }
      if (side === 'team' && !internal) {
        await this.tell(tx, found.orderId, 'dispute_updated', written!.id);
      }
      return written!;
    });
  }

  /** Escalade vers une équipe, ou clôture motivée. */
  async settle(
    actorId: string,
    id: string,
    change: { team: string } | { reason: string },
    correlationId: string,
  ): Promise<void> {
    await this.deps.db.transaction(async (tx) => {
      const found = await this.find(tx, id);
      await this.assertOthers(tx, actorId, found.orderId);
      if (found.status === 'closed') throw new ApiError('conflict');
      await tx
        .update(dispute)
        .set({
          ...('team' in change
            ? { status: 'escalated', team: change.team }
            : { status: 'closed', closingReason: change.reason }),
          updatedAt: new Date(),
        })
        .where(eq(dispute.id, id));
      if ('reason' in change) await this.tell(tx, found.orderId, 'dispute_updated', `${id}:closed`);
      await writeAudit(tx, {
        action: 'team' in change ? 'dispute.escalated' : 'dispute.closed',
        objectType: 'dispute',
        objectId: id,
        actorId,
        correlationId,
        metadata: change,
      });
    });
  }

  async ofOrder(userId: string, orderId: string) {
    await this.owned(this.deps.db, orderId, userId);
    const lines = await this.deps.db
      .select()
      .from(orderLine)
      .where(eq(orderLine.orderId, orderId))
      .orderBy(asc(orderLine.sku));
    return {
      lines: lines.map((line) => ({
        orderLineId: line.id,
        sku: line.sku,
        name: (line.snapshot as { name: string }).name,
        quantity: line.qty,
      })),
      returns: await this.returns(eq(returnRequest.orderId, orderId)),
      disputes: await this.disputes({ internal: false }, eq(dispute.orderId, orderId)),
    };
  }

  async returns(where?: ReturnType<typeof eq>, page = 1) {
    const rows = await this.deps.db
      .select()
      .from(returnRequest)
      .where(where)
      .orderBy(desc(returnRequest.createdAt), asc(returnRequest.id))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE);
    if (rows.length === 0) return [];
    const items = await this.deps.db
      .select()
      .from(returnItem)
      .where(
        inArray(
          returnItem.returnId,
          rows.map((row) => row.id),
        ),
      );
    return rows.map((row) => ({
      id: row.id,
      orderId: row.orderId,
      status: row.status as ReturnStatus,
      reason: row.reason,
      note: row.note,
      createdAt: row.createdAt.toISOString(),
      items: items
        .filter((item) => item.returnId === row.id)
        .map(({ orderLineId, quantity }) => ({ orderLineId, quantity })),
    }));
  }

  /** Sans `internal`, les notes internes sont écartées dans la requête. */
  async disputes(
    { internal, page = 1, reader }: { internal: boolean; page?: number; reader?: string },
    where?: ReturnType<typeof eq>,
  ) {
    const rows = await this.deps.db
      .select({ dispute, buyer: orders.userId })
      .from(dispute)
      .innerJoin(orders, eq(orders.id, dispute.orderId))
      .where(where)
      .orderBy(desc(dispute.createdAt), asc(dispute.id))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE);
    if (rows.length === 0) return [];
    const messages = await this.deps.db
      .select()
      .from(disputeMessage)
      .where(
        and(
          inArray(
            disputeMessage.disputeId,
            rows.map((row) => row.dispute.id),
          ),
          internal ? undefined : eq(disputeMessage.internal, false),
        ),
      )
      .orderBy(asc(disputeMessage.createdAt));
    return rows.map(({ dispute: row, buyer }) => ({
      id: row.id,
      // La jointure sur les commandes écarte les tickets sans commande.
      orderId: row.orderId!,
      closingReason: row.closingReason,
      category: row.category as DisputeCategory,
      status: row.status as 'open' | 'escalated' | 'closed',
      team: row.team as SupportTeam | null,
      createdAt: row.createdAt.toISOString(),
      messages: messages
        // Sur sa propre commande, l'équipe lit ce que lit un acheteur.
        .filter(
          (message) => message.disputeId === row.id && (!message.internal || buyer !== reader),
        )
        .map((message) => ({
          fromBuyer: message.authorId === buyer,
          internal: message.internal,
          body: message.body,
          at: message.createdAt.toISOString(),
        })),
    }));
  }

  /** Remboursement confirmé de la commande, pas déjà pris, qui couvre les articles rendus. */
  private async assertRefunds(
    tx: Transaction,
    found: typeof returnRequest.$inferSelect,
    refundId: string,
  ): Promise<void> {
    const [done] = await tx
      .select({ refund, order: orders })
      .from(refund)
      .innerJoin(payment, eq(payment.id, refund.paymentId))
      .innerJoin(orders, eq(orders.id, payment.orderId))
      .where(
        and(
          eq(refund.id, refundId),
          eq(payment.orderId, found.orderId),
          eq(refund.status, 'succeeded'),
          gte(refund.createdAt, found.createdAt),
        ),
      )
      // Verrou : deux retours ne prennent pas le même remboursement.
      .for('update', { of: refund });
    if (!done) throw new ApiError('conflict');
    const [taken] = await tx
      .select({ id: returnRequest.id })
      .from(returnRequest)
      .where(eq(returnRequest.refundId, refundId));
    const { currency, snapshot } = done.order;
    const lines = await tx
      .select()
      .from(orderLine)
      .where(eq(orderLine.orderId, found.orderId))
      .orderBy(asc(orderLine.sku));
    const paid = paidValues(
      lines.map((line) => numericToMinor(line.lineTotal, currency)),
      (snapshot as { discountMinor: number }).discountMinor,
    );
    const items = await tx.select().from(returnItem).where(eq(returnItem.returnId, found.id));
    const due = items.reduce((sum, item) => {
      const index = lines.findIndex((line) => line.id === item.orderLineId);
      const value = BigInt(paid[index]!) * BigInt(item.quantity);
      return sum + Number(value / BigInt(lines[index]!.qty));
    }, 0);
    const given = numericToMinor(done.refund.amount, done.refund.currency);
    if (taken || done.refund.currency !== currency || given < due) throw new ApiError('conflict');
  }

  private async owned(db: Database | Transaction, orderId: string, userId: string, lock = false) {
    const query = db
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.userId, userId)));
    const [order] = await (lock ? query.for('update') : query);
    if (!order) throw new ApiError('not_found');
    return order;
  }

  private async assertOthers(tx: Transaction, actorId: string, orderId: string): Promise<void> {
    const [order] = await tx
      .select({ userId: orders.userId })
      .from(orders)
      .where(eq(orders.id, orderId));
    assertNotOwn(actorId, order!.userId);
  }

  /** Les tickets sans commande (contact) relèvent de la file de support. */
  private async find(tx: Transaction, id: string) {
    const [found] = await tx.select().from(dispute).where(eq(dispute.id, id)).for('update');
    if (!found?.orderId) throw new ApiError('not_found');
    return { ...found, orderId: found.orderId };
  }

  private async tell(tx: Transaction, orderId: string, template: TriggerId, key: string) {
    const [order] = await tx
      .select({ userId: orders.userId, number: orders.number })
      .from(orders)
      .where(eq(orders.id, orderId));
    await emailUser(tx, order!.userId, template, `${template}:${key}`, {
      path: `commandes/${orderId}`,
      reference: order!.number,
    });
  }

  private publish(
    tx: Transaction,
    eventType: string,
    aggregateType: string,
    id: string,
    orderId: string,
    correlationId: string,
  ) {
    return appendOutboxEvent(tx, {
      eventType,
      aggregateType,
      aggregateId: id,
      payload: { orderId },
      correlationId,
      idempotencyKey: `${eventType}:${id}`,
    });
  }
}
