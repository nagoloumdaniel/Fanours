import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, like, lt, sql, type SQL } from 'drizzle-orm';
import { auditLog, notify, orderLine, orderStatusEvent, orders, payment, user } from '@fanours/db';
import {
  findTransition,
  toCsv,
  type OrderRole,
  type OrderStatus,
  type Role,
} from '@fanours/domain';
import { numericToMinor } from '@fanours/pricing';
import { writeAudit } from '../../common/audit.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import { assertNotOwn } from '../../common/own-order.js';
import type { SessionContext } from '../auth/sessions.js';
import type { ListQuery } from './contracts.js';

/**
 * Seules les transitions sans autre effet : expédition, paiement, litige et
 * remboursement ont leur propre parcours, qui déplace aussi stock et argent.
 */
export const MANUAL_TRANSITIONS = ['T09', 'T20', 'T33'] as const;

const EXPORT_LIMIT = 5000;

export function orderRoles(roles: readonly Role[]): OrderRole[] {
  return roles.flatMap((role): OrderRole[] => {
    if (role === 'super_admin') return ['order_manager'];
    return role === 'order_manager' ||
      role === 'logistics_operator' ||
      role === 'support_agent' ||
      role === 'compliance_manager'
      ? [role]
      : [];
  });
}

const manualFor = (status: OrderStatus, roles: readonly OrderRole[]) =>
  MANUAL_TRANSITIONS.map(findTransition).filter(
    (t) => t.from === status && t.roles.some((role) => roles.includes(role)),
  );

type Filters = Omit<ListQuery, 'after' | 'limit'> & { ids?: string[] | undefined };

function where({ status, country, currency, q, from, to, ids }: Filters): SQL | undefined {
  const next = (date: string) => new Date(new Date(date).getTime() + 86_400_000);
  return and(
    ids ? inArray(orders.id, ids) : undefined,
    status ? eq(orders.status, status) : undefined,
    country ? eq(orders.destinationCountry, country) : undefined,
    currency ? eq(orders.currency, currency) : undefined,
    // Le motif de la saisie exclut « % » et « _ ».
    q ? like(orders.number, `${q.toUpperCase()}%`) : undefined,
    from ? gte(orders.createdAt, new Date(from)) : undefined,
    to ? lt(orders.createdAt, next(to)) : undefined,
  );
}

const summary = (row: typeof orders.$inferSelect) => ({
  id: row.id,
  number: row.number,
  status: row.status as OrderStatus,
  salesMode: row.salesMode,
  country: row.destinationCountry,
  currency: row.currency,
  totalMinor: numericToMinor(row.totalAmount, row.currency),
  createdAt: row.createdAt.toISOString(),
});

@Injectable()
export class OrdersAdminService {
  constructor(@Inject(DEPS) private readonly deps: AppDeps) {}

  async list({ after, limit, ...filters }: ListQuery) {
    // Curseur : la position de la dernière ligne lue, stable quand des commandes arrivent.
    const cursor = after
      ? sql`(${orders.createdAt}, ${orders.id}) <
          (SELECT created_at, id FROM orders WHERE id = ${after})`
      : undefined;
    const rows = await this.deps.db
      .select()
      .from(orders)
      .where(and(where(filters), cursor))
      .orderBy(desc(orders.createdAt), desc(orders.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    return {
      orders: page.map(summary),
      next: rows.length > limit ? page.at(-1)!.id : null,
    };
  }

  /** `confidential` : client, adresses et notes internes (droit à part). */
  async detail(actor: SessionContext, id: string, confidential: boolean) {
    const { db } = this.deps;
    const [row] = await db.select().from(orders).where(eq(orders.id, id));
    if (!row) throw new ApiError('not_found');
    const [lines, events, payments] = await Promise.all([
      db.select().from(orderLine).where(eq(orderLine.orderId, id)).orderBy(asc(orderLine.sku)),
      db
        .select()
        .from(orderStatusEvent)
        .where(eq(orderStatusEvent.orderId, id))
        .orderBy(asc(orderStatusEvent.occurredAt)),
      db.select().from(payment).where(eq(payment.orderId, id)).orderBy(asc(payment.createdAt)),
    ]);
    const roles = orderRoles(actor.roles);
    const status = row.status as OrderStatus;
    const own = row.userId === actor.userId;
    const unpaid = status === 'pending_payment' || status === 'payment_failed';
    const minor = (value: string) => numericToMinor(value, row.currency);
    return {
      ...summary(row),
      incoterm: row.incoterm,
      lines: lines.map((line) => ({
        sku: line.sku,
        name: (line.snapshot as { name?: string }).name ?? line.sku,
        quantity: line.qty,
        unitMinor: minor(line.unitPrice),
        totalMinor: minor(line.lineTotal),
      })),
      events: events.map((event) => ({
        status: event.toStatus as OrderStatus,
        at: event.occurredAt.toISOString(),
        actor: event.actorType,
      })),
      payments: payments.map((p) => ({
        id: p.id,
        status: p.status,
        method: p.method,
        amountMinor: minor(p.amount),
        at: p.createdAt.toISOString(),
      })),
      confidential: confidential ? await this.confidential(row) : null,
      // Calculé ici : l'écran n'affiche que ce que l'API acceptera.
      actions: {
        transitions: own ? [] : manualFor(status, roles).map((t) => ({ id: t.id, to: t.to })),
        cancel: !own && unpaid && roles.some((r) => r === 'order_manager' || r === 'support_agent'),
      },
    };
  }

  private async confidential(row: typeof orders.$inferSelect) {
    const { db } = this.deps;
    const kept = row.snapshot as {
      shippingAddress?: Record<string, unknown>;
      billingAddress?: Record<string, unknown>;
    };
    const [buyer] = await db
      .select({ email: user.email })
      .from(user)
      .where(eq(user.id, row.userId));
    const notes = await db
      .select({ at: auditLog.occurredAt, author: user.email, metadata: auditLog.metadata })
      .from(auditLog)
      .leftJoin(user, eq(user.id, auditLog.actorId))
      .where(
        and(
          eq(auditLog.objectType, 'order'),
          eq(auditLog.objectId, row.id),
          eq(auditLog.action, 'order.note.created'),
        ),
      )
      .orderBy(asc(auditLog.id));
    const lines = (address: Record<string, unknown> | undefined) =>
      Object.values(address ?? {}).filter(
        (value): value is string => typeof value === 'string' && value !== '',
      );
    return {
      email: buyer?.email ?? '',
      shippingAddress: lines(kept.shippingAddress),
      billingAddress: lines(kept.billingAddress),
      notes: notes.map((note) => ({
        at: note.at.toISOString(),
        author: note.author ?? '',
        body: (note.metadata as { body?: string }).body ?? '',
      })),
    };
  }

  /** Note interne : une ligne du journal, donc ni modifiable ni supprimable. */
  async addNote(actor: SessionContext, id: string, body: string, correlationId: string) {
    await this.deps.db.transaction(async (tx) => {
      const [row] = await tx.select({ id: orders.id }).from(orders).where(eq(orders.id, id));
      if (!row) throw new ApiError('not_found');
      await writeAudit(tx, {
        action: 'order.note.created',
        objectType: 'order',
        objectId: id,
        actorId: actor.userId,
        metadata: { body },
        correlationId,
      });
    });
  }

  async transition(
    actor: SessionContext,
    id: string,
    transitionId: string,
    correlationId: string,
  ): Promise<void> {
    const roles = orderRoles(actor.roles);
    const done = await this.deps.db.transaction(async (tx) => {
      const [row] = await tx.select().from(orders).where(eq(orders.id, id)).for('update');
      if (!row) throw new ApiError('not_found');
      assertNotOwn(actor.userId, row.userId);
      const found = manualFor(row.status as OrderStatus, roles).find((t) => t.id === transitionId);
      if (!found) return false;
      await tx
        .update(orders)
        .set({ status: found.to, updatedAt: new Date() })
        .where(eq(orders.id, id));
      await tx.insert(orderStatusEvent).values({
        orderId: id,
        fromStatus: found.from,
        toStatus: found.to,
        actorType: 'admin',
        actorId: actor.userId,
        correlationId,
      });
      await writeAudit(tx, {
        action: 'order.transition',
        objectType: 'order',
        objectId: id,
        actorId: actor.userId,
        metadata: { transitionId },
        correlationId,
      });
      if (found.to === 'processing') {
        await notify(
          tx,
          row,
          'order_processing',
          `order_processing:${id}`,
          numericToMinor(row.totalAmount, row.currency),
        );
      }
      return true;
    });
    if (done) return;
    // Hors de la transaction : le refus reste écrit.
    await writeAudit(this.deps.db, {
      action: 'order.transition.denied',
      objectType: 'order',
      objectId: id,
      actorId: actor.userId,
      result: 'denied',
      metadata: { transitionId },
      correlationId,
    });
    throw new ApiError('conflict');
  }

  async export(actor: SessionContext, filters: Filters, correlationId: string) {
    const rows = await this.deps.db
      .select()
      .from(orders)
      .where(where(filters))
      .orderBy(desc(orders.createdAt))
      .limit(EXPORT_LIMIT + 1);
    // Une ligne de plus que la limite prouve que le fichier est incomplet.
    const truncated = rows.length > EXPORT_LIMIT;
    if (truncated) rows.pop();
    await writeAudit(this.deps.db, {
      action: 'order.exported',
      objectType: 'order',
      objectId: 'csv',
      actorId: actor.userId,
      metadata: { filters, rows: rows.length },
      correlationId,
    });
    const csv = toCsv([
      ['number', 'created_at', 'status', 'country', 'currency', 'total_minor'],
      ...rows
        .map(summary)
        .map((o) => [o.number, o.createdAt, o.status, o.country, o.currency, o.totalMinor]),
    ]);
    return { csv, truncated };
  }
}
