// Vues de travail : à expédier, envois bloqués, règles à revalider.
import { Controller, Get, Inject, Req } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Request } from 'express';
import { z } from 'zod';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { reply } from '../../common/http.js';
import { RequirePermission } from '../rbac/rbac.guard.js';

/** Fenêtre d'anticipation d'une revue. */
const REVIEW_DAYS = 30;

@Controller('v1/admin')
export class LogisticsController {
  constructor(@Inject(DEPS) private readonly deps: AppDeps) {}

  @RequirePermission('order', 'read')
  @Get('logistics/to-ship')
  async toShip(@Req() request: Request) {
    const found = await this.deps.db.execute(sql`
      SELECT o.id AS "orderId", o.number, o.status, o.destination_country AS country,
             o.incoterm, extract(day FROM now() - coalesce(o.paid_at, o.created_at))::int AS days
        FROM orders o
       WHERE o.status IN ('paid', 'confirmed', 'processing')
         AND NOT EXISTS (SELECT 1 FROM shipment s WHERE s.order_id = o.id)
       ORDER BY coalesce(o.paid_at, o.created_at) LIMIT 100`);
    return reply(request, z.unknown(), found.rows);
  }

  @RequirePermission('order', 'read')
  @Get('logistics/exceptions')
  async exceptions(@Req() request: Request) {
    const found = await this.deps.db.execute(sql`
      SELECT s.id, o.id AS "orderId", o.number, o.destination_country AS country,
             s.carrier, s.tracking_number AS "trackingNumber", s.status,
             extract(day FROM now() - s.updated_at)::int AS days
        FROM shipment s JOIN orders o ON o.id = s.order_id
       WHERE s.status IN ('customs_hold', 'action_required', 'exception', 'returned')
       ORDER BY s.updated_at LIMIT 100`);
    return reply(request, z.unknown(), found.rows);
  }

  /** Versions de règles dont la revue ou la fin de validité approche ou est passée. */
  @RequirePermission('customs_rule', 'read')
  @Get('compliance/review-due')
  async reviewDue(@Req() request: Request) {
    const found = await this.deps.db.execute(sql`
      SELECT v.id, r.id AS "ruleId", r.key, r.country_code AS country, r.rule_type AS "ruleType",
             v.certainty, v.review_due_at AS "reviewDueAt", v.valid_to AS "validTo",
             (coalesce(v.valid_to, 'infinity') <= now()) AS expired
        FROM trade_rule_version v JOIN trade_rule r ON r.id = v.trade_rule_id
       WHERE r.is_active
         AND v.version_no = (SELECT max(n.version_no) FROM trade_rule_version n
                              WHERE n.trade_rule_id = r.id)
         AND least(v.review_due_at, v.valid_to) < now() + make_interval(days => ${REVIEW_DAYS})
       ORDER BY least(v.review_due_at, v.valid_to) LIMIT 200`);
    return reply(request, z.unknown(), found.rows);
  }
}
