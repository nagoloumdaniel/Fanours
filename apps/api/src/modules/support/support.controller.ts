// File de tickets : litiges de commande et messages de contact, au même endroit.
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { and, asc, count, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import {
  dispute,
  disputeMessage,
  EMAIL_TEMPLATE_VERSION,
  emailDelivery,
  orders,
  payment,
  refund,
  shipment,
  user,
  type Transaction,
} from '@fanours/db';
import {
  DISPUTE_CATEGORIES,
  PRIORITIES,
  slaState,
  SUPPORT_TEAMS,
  type DisputeCategory,
  type Priority,
} from '@fanours/domain';
import { numericToMinor } from '@fanours/pricing';
import type { Request } from 'express';
import { z } from 'zod';
import { writeAudit } from '../../common/audit.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import { reply } from '../../common/http.js';
import { text } from '../../common/input.js';
import { assertNotOwn } from '../../common/own-order.js';
import { authOf } from '../auth/auth.controller.js';
import type { SessionContext } from '../auth/sessions.js';
import { idOutput, idParam } from '../catalog/contracts.js';
import { RequirePermission } from '../rbac/rbac.guard.js';
import { RbacService } from '../rbac/rbac.service.js';
import { closing, escalation, staffMessage } from '../returns/contracts.js';
import { ReturnsService } from '../returns/returns.service.js';

const PAGE_SIZE = 30;

const listQuery = z.strictObject({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  status: z.enum(['open', 'escalated', 'closed']).optional(),
  priority: z.enum(PRIORITIES).optional(),
  mine: z.enum(['true']).optional(),
  q: text().trim().max(100).optional(),
});
const assignInput = z.strictObject({ mine: z.boolean(), priority: z.enum(PRIORITIES) });
const refundAsk = z.strictObject({
  amountMinor: z.number().int().positive(),
  reason: text().trim().min(3).max(500),
});
const done = z.strictObject({ done: z.boolean() });

const row = z.strictObject({
  id: z.uuid(),
  source: z.enum(['order', 'contact', 'account_deletion']),
  category: z.enum(DISPUTE_CATEGORIES),
  status: z.enum(['open', 'escalated', 'closed']),
  team: z.enum(SUPPORT_TEAMS).nullable(),
  priority: z.enum(PRIORITIES),
  subject: z.string().nullable(),
  email: z.string(),
  locale: z.string(),
  assigned: z.enum(['me', 'other', 'nobody']),
  orderId: z.uuid().nullable(),
  /** Compte qui a demandé sa suppression, même si son adresse a changé depuis. */
  accountId: z.uuid().nullable(),
  orderNumber: z.string().nullable(),
  createdAt: z.iso.datetime(),
  sla: z.strictObject({ dueAt: z.iso.datetime(), state: z.enum(['ok', 'warning', 'breached']) }),
});
const detail = row.extend({
  closingReason: z.string().nullable(),
  refundRequestedMinor: z.number().int().nullable(),
  messages: z.array(
    z.strictObject({
      fromCustomer: z.boolean(),
      internal: z.boolean(),
      body: z.string(),
      at: z.iso.datetime(),
    }),
  ),
  order: z
    .strictObject({
      status: z.string(),
      currency: z.string(),
      totalMinor: z.number().int(),
      refundableMinor: z.number().int(),
      shipments: z.array(
        z.strictObject({ carrier: z.string(), trackingNumber: z.string(), status: z.string() }),
      ),
    })
    .nullable(),
});

@Controller('v1/admin/support/tickets')
export class SupportController {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(ReturnsService) private readonly returns: ReturnsService,
    @Inject(RbacService) private readonly rbac: RbacService,
  ) {}

  @RequirePermission('support_ticket', 'read')
  @Get()
  async list(@Query() query: unknown, @Req() request: Request) {
    const filter = listQuery.parse(query);
    const { userId } = authOf(request);
    const like = filter.q ? `%${filter.q.replace(/[\\%_]/g, '\\$&')}%` : undefined;
    const rows = await this.rows(
      userId,
      and(
        filter.status ? eq(dispute.status, filter.status) : undefined,
        filter.priority ? eq(dispute.priority, filter.priority) : undefined,
        filter.mine ? eq(dispute.assignedTo, userId) : undefined,
        like
          ? or(
              ilike(dispute.subject, like),
              ilike(dispute.contactEmail, like),
              ilike(orders.number, like),
              ilike(user.email, like),
            )
          : undefined,
      ),
      filter.page,
    );
    return reply(request, z.strictObject({ tickets: z.array(row) }), { tickets: rows });
  }

  @RequirePermission('support_ticket', 'read')
  @Get(':id')
  async get(@Param('id') key: string, @Req() request: Request) {
    const id = idParam.parse(key);
    const { db } = this.deps;
    const [found] = await this.rows(authOf(request).userId, eq(dispute.id, id), 1);
    if (!found) throw new ApiError('not_found');
    const [ticket] = await db.select().from(dispute).where(eq(dispute.id, id));
    const messages = await db
      .select()
      .from(disputeMessage)
      .where(eq(disputeMessage.disputeId, id))
      .orderBy(asc(disputeMessage.createdAt))
      .limit(200);
    const buyer = await this.buyerOf(found.orderId);
    // Mêmes règles que les litiges, et personne ne lit les notes écrites sur son propre dossier.
    const actor = authOf(request);
    const own =
      buyer === actor.userId ||
      ticket!.accountId === actor.userId ||
      ticket!.contactEmail === actor.email.toLowerCase();
    const notes = !own && (!found.orderId || (await this.rbac.seesConfidential(actor)));
    return reply(request, detail, {
      ...found,
      closingReason: ticket!.closingReason,
      refundRequestedMinor: ticket!.refundRequestedMinor,
      messages: messages
        .filter((message) => notes || !message.internal)
        .map((message) => ({
          fromCustomer: message.authorId === null || message.authorId === buyer,
          internal: message.internal,
          body: message.body,
          at: message.createdAt.toISOString(),
        })),
      order: found.orderId ? await this.orderOf(found.orderId) : null,
    });
  }

  @RequirePermission('support_ticket', 'update')
  @Post(':id/assign')
  @HttpCode(200)
  async assign(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const input = assignInput.parse(body);
    const actor = authOf(request);
    await this.write(key, actor, request, 'support_ticket.assigned', input, async (tx, ticket) => {
      await tx
        .update(dispute)
        .set({
          assignedTo: input.mine ? actor.userId : null,
          priority: input.priority,
          updatedAt: new Date(),
        })
        .where(eq(dispute.id, ticket.id));
    });
    return reply(request, done, { done: true });
  }

  @RequirePermission('support_ticket', 'update')
  @Post(':id/replies')
  @HttpCode(200)
  async answer(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const input = staffMessage.parse(body);
    const actor = authOf(request);
    const id = idParam.parse(key);
    const ticket = await this.find(id);
    if (ticket.orderId) {
      return reply(
        request,
        idOutput,
        await this.returns.message(actor.userId, id, input, 'team', request.correlationId),
      );
    }
    let written = '';
    await this.write(key, actor, request, 'support_ticket.replied', {}, async (tx, found) => {
      if (found.status === 'closed' && !input.internal) throw new ApiError('conflict');
      const [made] = await tx
        .insert(disputeMessage)
        .values({ disputeId: id, authorId: actor.userId, ...input })
        .returning({ id: disputeMessage.id });
      written = made!.id;
      if (input.internal) return;
      // Le visiteur n'a pas d'espace : la réponse part dans l'e-mail.
      await tx.insert(emailDelivery).values({
        templateKey: 'support_reply',
        templateVersion: EMAIL_TEMPLATE_VERSION,
        toEmail: found.contactEmail!,
        locale: found.locale!,
        payload: { path: 'contact', message: input.body },
        idempotencyKey: `support_reply:${written}`,
      });
    });
    return reply(request, idOutput, { id: written });
  }

  @RequirePermission('support_ticket', 'update')
  @Post(':id/escalate')
  @HttpCode(200)
  async escalate(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    return this.settle(key, escalation.parse(body), request);
  }

  @RequirePermission('support_ticket', 'update')
  @Post(':id/close')
  @HttpCode(200)
  async close(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    return this.settle(key, closing.parse(body), request);
  }

  /** Le support demande, la finance décide : rien n'est remboursé ici. */
  @RequirePermission('support_ticket', 'update')
  @Post(':id/refund-requests')
  @HttpCode(200)
  async askRefund(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const input = refundAsk.parse(body);
    const actor = authOf(request);
    const metadata = { amountMinor: input.amountMinor };
    await this.write(
      key,
      actor,
      request,
      'support.refund_requested',
      metadata,
      async (tx, ticket) => {
        if (!ticket.orderId || ticket.status === 'closed') throw new ApiError('conflict');
        const order = await this.orderOf(ticket.orderId);
        if (input.amountMinor > order.refundableMinor) throw new ApiError('conflict');
        // Conditionnel : un second envoi ne crée pas de seconde demande.
        const changed = await tx
          .update(dispute)
          .set({
            refundRequestedMinor: input.amountMinor,
            status: 'escalated',
            team: 'finance',
            updatedAt: new Date(),
          })
          .where(and(eq(dispute.id, ticket.id), isNull(dispute.refundRequestedMinor)))
          .returning({ id: dispute.id });
        if (changed.length === 0) throw new ApiError('conflict');
        await tx.insert(disputeMessage).values({
          disputeId: ticket.id,
          authorId: actor.userId,
          internal: true,
          body: input.reason,
        });
      },
    );
    return reply(request, done, { done: true });
  }

  private async settle(
    key: string,
    change: { team: string } | { reason: string },
    request: Request,
  ) {
    const actor = authOf(request);
    const id = idParam.parse(key);
    const ticket = await this.find(id);
    if (ticket.orderId) {
      await this.returns.settle(actor.userId, id, change, request.correlationId);
      return reply(request, done, { done: true });
    }
    const action = 'team' in change ? 'dispute.escalated' : 'dispute.closed';
    await this.write(key, actor, request, action, change, async (tx, found) => {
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
    });
    return reply(request, done, { done: true });
  }

  /** Ticket verrouillé, jamais le sien, effet et trace dans la même transaction. */
  private async write(
    key: string,
    actor: SessionContext,
    request: Request,
    action: string,
    metadata: Record<string, unknown>,
    effect: (tx: Transaction, ticket: typeof dispute.$inferSelect) => Promise<void>,
  ): Promise<void> {
    const id = idParam.parse(key);
    await this.deps.db.transaction(async (tx) => {
      const [ticket] = await tx.select().from(dispute).where(eq(dispute.id, id)).for('update');
      if (!ticket) throw new ApiError('not_found');
      const buyer = await this.buyerOf(ticket.orderId);
      if (buyer) assertNotOwn(actor.userId, buyer);
      // L'adresse du compte peut changer après la demande : l'identifiant, non.
      if (ticket.accountId === actor.userId || ticket.contactEmail === actor.email.toLowerCase()) {
        throw new ApiError('self_approval_forbidden');
      }
      await effect(tx, ticket);
      await writeAudit(tx, {
        action,
        objectType: 'dispute',
        objectId: id,
        actorId: actor.userId,
        correlationId: request.correlationId,
        metadata,
      });
    });
  }

  private async find(id: string) {
    const [ticket] = await this.deps.db.select().from(dispute).where(eq(dispute.id, id));
    if (!ticket) throw new ApiError('not_found');
    return ticket;
  }

  private async buyerOf(orderId: string | null): Promise<string | null> {
    if (!orderId) return null;
    const [order] = await this.deps.db
      .select({ userId: orders.userId })
      .from(orders)
      .where(eq(orders.id, orderId));
    return order?.userId ?? null;
  }

  private async rows(userId: string, where: SQL | undefined, page: number) {
    const found = await this.deps.db
      .select({ dispute, number: orders.number, email: user.email, locale: user.locale })
      .from(dispute)
      .leftJoin(orders, eq(orders.id, dispute.orderId))
      .leftJoin(user, eq(user.id, orders.userId))
      .where(where)
      .orderBy(desc(dispute.updatedAt), asc(dispute.id))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE);
    if (found.length === 0) return [];
    // Première réponse visible envoyée par l'équipe : elle arrête le délai.
    const answers = await this.deps.db
      .select({
        id: disputeMessage.disputeId,
        at: sql<string>`min(${disputeMessage.createdAt})`,
        n: count(),
      })
      .from(disputeMessage)
      .innerJoin(dispute, eq(dispute.id, disputeMessage.disputeId))
      .leftJoin(orders, eq(orders.id, dispute.orderId))
      .where(
        and(
          inArray(
            disputeMessage.disputeId,
            found.map((entry) => entry.dispute.id),
          ),
          eq(disputeMessage.internal, false),
          sql`${disputeMessage.authorId} IS NOT NULL
              AND ${disputeMessage.authorId} IS DISTINCT FROM ${orders.userId}`,
        ),
      )
      .groupBy(disputeMessage.disputeId);
    const now = Date.now();
    return found.map(({ dispute: ticket, number, email, locale }) => {
      const answered = answers.find((entry) => entry.id === ticket.id);
      const sla = slaState(
        ticket.priority as Priority,
        ticket.createdAt.getTime(),
        answered ? new Date(answered.at).getTime() : null,
        now,
      );
      return {
        id: ticket.id,
        source: ticket.source as 'order' | 'contact' | 'account_deletion',
        category: ticket.category as DisputeCategory,
        status: ticket.status as 'open' | 'escalated' | 'closed',
        team: ticket.team as (typeof SUPPORT_TEAMS)[number] | null,
        priority: ticket.priority as Priority,
        subject: ticket.subject,
        accountId: ticket.accountId,
        email: ticket.contactEmail ?? email ?? '',
        locale: ticket.locale ?? locale ?? 'fr-FR',
        assigned:
          ticket.assignedTo === null ? 'nobody' : ticket.assignedTo === userId ? 'me' : 'other',
        orderId: ticket.orderId,
        orderNumber: number,
        createdAt: ticket.createdAt.toISOString(),
        sla: { dueAt: new Date(sla.dueAt).toISOString(), state: sla.state },
      };
    });
  }

  private async orderOf(orderId: string) {
    const { db } = this.deps;
    const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
    const { currency } = order!;
    const paid = await db
      .select({ amount: payment.amount, id: payment.id })
      .from(payment)
      .where(
        and(
          eq(payment.orderId, orderId),
          inArray(payment.status, ['succeeded', 'partially_refunded']),
        ),
      );
    const given = paid.length
      ? await db
          .select({ amount: refund.amount })
          .from(refund)
          .where(
            and(
              inArray(
                refund.paymentId,
                paid.map((entry) => entry.id),
              ),
              inArray(refund.status, ['pending', 'succeeded']),
            ),
          )
      : [];
    const sum = (rows: readonly { amount: string }[]) =>
      rows.reduce((total, entry) => total + numericToMinor(entry.amount, currency), 0);
    const shipments = await db
      .select({
        carrier: shipment.carrier,
        trackingNumber: shipment.trackingNumber,
        status: shipment.status,
      })
      .from(shipment)
      .where(eq(shipment.orderId, orderId));
    return {
      status: order!.status,
      currency,
      totalMinor: numericToMinor(order!.totalAmount, currency),
      refundableMinor: sum(paid) - sum(given),
      shipments,
    };
  }
}
