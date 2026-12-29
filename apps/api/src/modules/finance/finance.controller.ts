// Finance : indicateurs avec leur base, rapprochement quotidien, export à deux personnes.
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import {
  orders,
  paymentReconciliation,
  paymentReconciliationLine as line,
  paymentReconciliationNote as history,
  reconcileDay,
} from '@fanours/db';
import { toCsv } from '@fanours/domain';
import type { Request } from 'express';
import { z } from 'zod';
import { adminWrite } from '../../common/admin-write.js';
import { writeAudit } from '../../common/audit.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import { reply } from '../../common/http.js';
import { authOf } from '../auth/auth.controller.js';
import { idOutput, idParam } from '../catalog/contracts.js';
import { providerFor } from '../payment/provider.js';
import { ApprovalService } from '../rbac/approval.service.js';
import { RequirePermission } from '../rbac/rbac.guard.js';

/** Une année au plus : borne la requête et le fichier. */
const period = z
  .strictObject({ from: z.iso.date(), to: z.iso.date() })
  .refine((p) => p.from <= p.to && Date.parse(p.to) - Date.parse(p.from) <= 366 * 86_400_000);
const runInput = z.strictObject({ day: z.iso.date() });
/** La proposition lue avant d'approuver : une autre, arrivée depuis, fait refuser. */
const approval = z.strictObject({ noteId: z.number().int().positive() });
const lineQuery = z.strictObject({
  status: z.enum(['variance', 'missing_internal', 'missing_provider', 'matched']).optional(),
  state: z.enum(['open', 'investigating', 'pending_review', 'accepted', 'resolved']).optional(),
});
const annotation = z.strictObject({
  action: z.enum(['investigate', 'accept', 'resolve']),
  note: z.string().trim().min(10).max(1000),
});
const PROPOSED = { investigate: null, accept: 'accepted', resolve: 'resolved' } as const;

const bounds = (from: string, to: string, column: string) =>
  sql`${sql.raw(column)} >= ${from}::date::timestamp AT TIME ZONE 'UTC'
    AND ${sql.raw(column)} < (${to}::date + 1)::timestamp AT TIME ZONE 'UTC'`;

@Controller('v1/admin/finance')
export class FinanceController {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(ApprovalService) private readonly approvals: ApprovalService,
  ) {}

  /** Chaque montant porte sa base ; deux bases ne sont jamais additionnées. */
  @RequirePermission('export_financial', 'read')
  @Get('summary')
  async summary(@Query() query: unknown, @Req() request: Request) {
    const { from, to } = period.parse(query);
    const rows = await this.deps.db.execute<{
      basis: string;
      currency: string | null;
      minor: string | null;
      count: number;
    }>(sql`
      SELECT 'gross_revenue' AS basis, currency,
             sum(minor_units(total_amount, currency::text))::bigint AS minor, count(*)::int AS count
        FROM orders WHERE ${bounds(from, to, 'paid_at')} AND status <> 'cancelled' GROUP BY currency
      UNION ALL
      SELECT 'orders_created', NULL, NULL, count(*)::int FROM orders
       WHERE ${bounds(from, to, 'created_at')}
      UNION ALL
      SELECT 'cash_received', currency, sum(minor)::bigint, count(*)::int FROM (
        SELECT currency, minor_units(amount, currency::text) AS minor FROM payment
         WHERE ${bounds(from, to, 'paid_at')}
        UNION ALL
        SELECT currency, -minor_units(amount, currency::text) FROM refund
         WHERE status = 'succeeded' AND ${bounds(from, to, 'updated_at')}
      ) cash GROUP BY currency
      ORDER BY 1, 2`);
    return reply(request, z.unknown(), {
      figures: rows.rows.map((row) => ({
        basis: row.basis,
        currency: row.currency,
        amountMinor: row.minor === null ? null : Number(row.minor),
        count: row.count,
      })),
    });
  }

  @RequirePermission('export_financial', 'export')
  @Post('reconciliations')
  @HttpCode(200)
  async run(@Body() body: unknown, @Req() request: Request) {
    const { day } = runInput.parse(body);
    if (day > new Date().toISOString().slice(0, 10)) throw new ApiError('validation_failed');
    const startedBy = authOf(request).userId;
    const provider = providerFor(this.deps.config);
    // Appel réseau avant la transaction.
    const statement = await provider?.statement(day);
    const done = await this.deps.db.transaction(async (tx) => {
      const result = await reconcileDay(tx, day, {
        startedBy,
        ...(provider ? { provider: provider.name, statement: statement! } : {}),
      });
      await writeAudit(tx, {
        action: 'finance.reconciliation.run',
        objectType: 'payment_reconciliation',
        objectId: result.runId,
        actorId: startedBy,
        correlationId: request.correlationId,
        metadata: { day, runId: result.runId },
      });
      return result;
    });
    return reply(request, z.unknown(), done);
  }

  @RequirePermission('export_financial', 'read')
  @Get('reconciliations/lines')
  async lines(@Query() query: unknown, @Req() request: Request) {
    const { status, state } = lineQuery.parse(query);
    const rows = await this.deps.db
      .select({
        line,
        day: paymentReconciliation.day,
        orderNumber: orders.number,
      })
      .from(line)
      .innerJoin(paymentReconciliation, eq(paymentReconciliation.id, line.runId))
      .leftJoin(orders, eq(orders.id, line.orderId))
      .where(
        and(
          status ? eq(line.status, status) : ne(line.status, 'matched'),
          state ? eq(line.state, state) : undefined,
        ),
      )
      .orderBy(desc(paymentReconciliation.day), line.reference)
      .limit(200);
    const counts = await this.deps.db
      .select({ state: line.state, n: sql<number>`count(*)::int` })
      .from(line)
      .where(ne(line.status, 'matched'))
      .groupBy(line.state);
    const notes = rows.length
      ? await this.deps.db
          .select()
          .from(history)
          .where(
            inArray(
              history.lineId,
              rows.map((row) => row.line.id),
            ),
          )
          .orderBy(asc(history.id))
      : [];
    return reply(request, z.unknown(), {
      lines: rows.map((row) => ({
        ...row.line,
        day: row.day,
        orderNumber: row.orderNumber,
        history: notes
          .filter((entry) => entry.lineId === row.line.id)
          .map((entry) => ({
            id: entry.id,
            action: entry.action,
            note: entry.note,
            actorId: entry.actorId,
            at: entry.createdAt.toISOString(),
          })),
      })),
      counts: Object.fromEntries(counts.map((c) => [c.state, c.n])),
    });
  }

  /**
   * L'écart reste affiché : on le suit, on ne l'efface pas. Clore (accepter ou
   * résoudre) n'est qu'une proposition tant qu'une seconde personne n'a pas approuvé.
   */
  @RequirePermission('export_financial', 'update')
  @Patch('reconciliations/lines/:id')
  async annotate(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const id = idParam.parse(key);
    const { action, note } = annotation.parse(body);
    const actor = authOf(request).userId;
    const proposed = PROPOSED[action];
    const done = await adminWrite(
      this.deps,
      request,
      {
        action: `finance.reconciliation.${proposed ? 'proposed' : 'investigating'}`,
        objectType: 'payment_reconciliation_line',
        metadata: { lineId: id },
      },
      async (tx) => {
        const [row] = await tx
          .update(line)
          .set({
            state: proposed ? 'pending_review' : 'investigating',
            proposedState: proposed,
            note,
            ownerId: actor,
            resolvedAt: null,
            resolvedBy: null,
          })
          .where(and(eq(line.id, id), ne(line.status, 'matched'), ne(line.state, 'resolved')))
          .returning({ id: line.id });
        if (!row) throw new ApiError('not_found');
        await tx.insert(history).values({ lineId: id, actorId: actor, action, note });
        return row;
      },
    );
    return reply(request, idOutput, done);
  }

  @RequirePermission('export_financial', 'approve')
  @Post('reconciliations/lines/:id/approve')
  @HttpCode(200)
  async approveLine(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const id = idParam.parse(key);
    const { noteId } = approval.parse(body);
    const actor = authOf(request).userId;
    const done = await adminWrite(
      this.deps,
      request,
      {
        action: 'finance.reconciliation.approved',
        objectType: 'payment_reconciliation_line',
        metadata: { lineId: id },
      },
      async (tx) => {
        const [found] = await tx.select().from(line).where(eq(line.id, id)).for('update');
        if (!found) throw new ApiError('not_found');
        if (found.state !== 'pending_review') throw new ApiError('conflict');
        if (found.ownerId === actor) throw new ApiError('self_approval_forbidden');
        const [latest] = await tx
          .select({ id: history.id })
          .from(history)
          .where(eq(history.lineId, id))
          .orderBy(desc(history.id))
          .limit(1);
        if (latest?.id !== noteId) throw new ApiError('conflict');
        const resolved = found.proposedState === 'resolved';
        await tx
          .update(line)
          .set({
            state: found.proposedState!,
            proposedState: null,
            resolvedAt: resolved ? sql`now()` : null,
            resolvedBy: resolved ? actor : null,
          })
          .where(eq(line.id, id));
        await tx
          .insert(history)
          .values({ lineId: id, actorId: actor, action: 'approve', note: found.note! });
        return { id };
      },
    );
    return reply(request, idOutput, done);
  }

  @RequirePermission('export_financial', 'read')
  @Get('exports')
  async pending(@Req() request: Request) {
    return reply(request, z.unknown(), await this.approvals.pending('financial_export'));
  }

  /** Aucun fichier à ce stade : seulement la demande, à faire approuver. */
  @RequirePermission('export_financial', 'export')
  @Post('exports')
  async request(@Body() body: unknown, @Req() request: Request) {
    const payload = period.parse(body);
    const created = await this.approvals.request(
      authOf(request),
      { kind: 'financial_export', payload },
      request.correlationId,
    );
    return reply(request, idOutput, created);
  }

  @RequirePermission('export_financial', 'approve')
  @Post('exports/:id/approve')
  async approve(@Param('id') key: string, @Req() request: Request) {
    const { id } = await this.approvals.get('financial_export', idParam.parse(key));
    await this.approvals.approve(authOf(request), id, request.correlationId);
    return reply(request, idOutput, { id });
  }

  /**
   * Une approbation donne un seul fichier, à la personne qui l'a demandé. Il est
   * produit à la volée et n'est conservé nulle part.
   */
  @RequirePermission('export_financial', 'export')
  @Post('exports/:id/execute')
  async execute(@Param('id') key: string, @Req() request: Request) {
    const found = await this.approvals.get('financial_export', idParam.parse(key));
    const actor = authOf(request);
    if (found.requestedBy !== actor.userId) throw new ApiError('forbidden');
    const { from, to } = period.parse(found.payload);
    let csv = '';
    await this.approvals.execute(
      actor,
      found.id,
      { kind: 'financial_export', payload: found.payload as Record<string, unknown> },
      `export:${found.id}`,
      request.correlationId,
      async (tx) => {
        const rows = await tx.execute<{
          at: string;
          number: string;
          kind: string;
          currency: string;
          amount: string;
          status: string;
        }>(sql`
          SELECT to_char(p.paid_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS at,
                 o.number, 'payment' AS kind, p.currency, p.amount::text AS amount, p.status
            FROM payment p JOIN orders o ON o.id = p.order_id
           WHERE ${bounds(from, to, 'p.paid_at')}
          UNION ALL
          SELECT to_char(r.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                 o.number, 'refund', r.currency, r.amount::text, r.status
            FROM refund r JOIN payment p ON p.id = r.payment_id
            JOIN orders o ON o.id = p.order_id
           WHERE r.status = 'succeeded' AND ${bounds(from, to, 'r.updated_at')}
          ORDER BY 1`);
        csv = toCsv([
          ['date', 'order', 'kind', 'currency', 'amount', 'status'],
          ...rows.rows.map((r) => [r.at, r.number, r.kind, r.currency, r.amount, r.status]),
        ]);
        await writeAudit(tx, {
          action: 'finance.export.executed',
          objectType: 'admin_action_approval',
          objectId: found.id,
          actorId: actor.userId,
          correlationId: request.correlationId,
          metadata: { rows: rows.rows.length },
        });
      },
    );
    return reply(request, z.strictObject({ csv: z.string() }), { csv });
  }
}
