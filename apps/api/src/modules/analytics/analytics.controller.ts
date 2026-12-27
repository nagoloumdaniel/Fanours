// Vue globale (cahier §16.2) : des agrégats lus en direct, sans donnée personnelle.
// Ce qui n'a pas de source est « indisponible » avec sa raison, jamais zéro.
import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { KPI_DEFINITIONS, SLA_HOURS, type KpiDefinition, type KpiReason } from '@fanours/domain';
import type { Request } from 'express';
import { z } from 'zod';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { reply } from '../../common/http.js';
import { RATE_LIMITS, rateLimit } from '../../common/rate-limit.js';
import { effectiveStatus } from '../quote/status.js';
import { authOf } from '../auth/auth.controller.js';
import { RequirePermission } from '../rbac/rbac.guard.js';
import { RbacService } from '../rbac/rbac.service.js';

const DAY_MS = 86_400_000;
const LOCALES = ['fr-FR', 'en', 'zh-CN'] as const;

const filters = z.strictObject({
  from: z.iso.date(),
  to: z.iso.date(),
  country: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .optional(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .optional(),
  segment: z.enum(['b2b', 'b2c']).optional(),
  category: z.uuid().optional(),
  locale: z.enum(LOCALES).default('fr-FR'),
});
/** Une année au plus : borne la requête et la courbe. */
const period = filters.refine(
  (p) => p.from <= p.to && Date.parse(p.to) - Date.parse(p.from) <= 366 * DAY_MS,
);
type Filters = z.infer<typeof filters>;

const value = z.strictObject({
  key: z.string(),
  currency: z.string().nullable(),
  value: z.number().nullable(),
  reason: z.string().nullable(),
});
type Value = z.infer<typeof value>;

const product = z.strictObject({
  sku: z.string(),
  name: z.string(),
  quantity: z.number().int(),
  previous: z.number().int(),
});

const overview = z.strictObject({
  computedAt: z.iso.datetime(),
  values: z.array(value),
  topProducts: z.array(product),
  decliningProducts: z.array(product),
  options: z.strictObject({
    countries: z.array(z.string()),
    currencies: z.array(z.string()),
    categories: z.array(z.strictObject({ id: z.uuid(), name: z.string() })),
  }),
});

const series = z.strictObject({
  currency: z.string(),
  days: z.array(z.string()),
  /** Montants absents sans le droit de lire les commandes. */
  grossRevenue: z.array(z.number().int()).nullable(),
  /** Absente quand le filtre ne peut pas s'y appliquer. */
  cashReceived: z.array(z.number().int()).nullable(),
  ordersCreated: z.array(z.number().int()),
});

const within = (column: string, from: string, to: string): SQL =>
  sql`${sql.raw(column)} >= ${from}::date::timestamp AT TIME ZONE 'UTC'
    AND ${sql.raw(column)} < (${to}::date + 1)::timestamp AT TIME ZONE 'UTC'`;

const B2B = sql`EXISTS (SELECT 1 FROM business_account ba
  WHERE ba.user_id = o.user_id AND ba.status = 'approved')`;

const inCategory = (category: string): SQL => sql`
  order_line l
    JOIN product_variant v ON v.id = l.variant_id
    JOIN product p ON p.id = v.product_id
    JOIN category c ON c.id = p.category_id
   WHERE (c.id = ${category} OR c.parent_id = ${category}) AND l.order_id = o.id`;

/** Filtres portés par la commande `o`. */
function scope(f: Filters): SQL {
  const parts: SQL[] = [sql`TRUE`];
  if (f.country) parts.push(sql`o.destination_country = ${f.country}`);
  if (f.currency) parts.push(sql`o.currency = ${f.currency}`);
  if (f.segment) parts.push(f.segment === 'b2b' ? B2B : sql`NOT ${B2B}`);
  if (f.category) parts.push(sql`EXISTS (SELECT 1 FROM ${inCategory(f.category)})`);
  return sql.join(parts, sql` AND `);
}

/** Montant d'une commande : ses seules lignes de la catégorie quand elle est filtrée. */
const orderMinor = (f: Filters): SQL =>
  f.category
    ? sql`(SELECT coalesce(sum(minor_units(l.line_total, o.currency::text)), 0)
             FROM ${inCategory(f.category)})`
    : sql`minor_units(o.total_amount, o.currency::text)`;

const round = (n: number, digits: number) => Math.round(n * 10 ** digits) / 10 ** digits;
const ratio = (part: number, whole: number) =>
  whole === 0 ? null : round((part / whole) * 100, 2);

interface Money {
  readonly currency: string;
  readonly minor: number;
  readonly count: number;
}

@Controller('v1/admin/analytics')
export class AnalyticsController {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(RbacService) private readonly rbac: RbacService,
  ) {}

  /** `analytics:read` seul donne des nombres et des taux, jamais de montants. */
  private async seesAmounts(request: Request): Promise<boolean> {
    return (await this.rbac.permissionsOf(authOf(request))).has('order:read');
  }

  private async throttle(request: Request): Promise<void> {
    const key = `analytics:${authOf(request).userId}`;
    await rateLimit(this.deps.redis, key, RATE_LIMITS.analytics);
  }

  private async rows<T extends Record<string, unknown>>(query: SQL): Promise<T[]> {
    return (await this.deps.db.execute<T>(query)).rows as T[];
  }

  private async money(query: SQL): Promise<Map<string, Money>> {
    const found = await this.rows<{ currency: string; minor: string; count: number }>(query);
    return new Map(found.map((r) => [r.currency, { ...r, minor: Number(r.minor) }]));
  }

  @RequirePermission('analytics', 'read')
  @Get('overview')
  async overview(@Query() query: unknown, @Req() request: Request) {
    const f = period.parse(query);
    await this.throttle(request);
    const [orders, amounts, operations, products, options] = await Promise.all([
      this.activity(f),
      this.amounts(f),
      this.operations(f),
      this.products(f),
      this.options(f.locale),
    ]);
    const counted = { ...orders, ...operations };
    const money = await this.seesAmounts(request);
    const definitions = KPI_DEFINITIONS.filter((d) => money || d.unit !== 'money');
    return reply(request, overview, {
      computedAt: new Date().toISOString(),
      values: definitions.flatMap((definition) => this.valuesOf(definition, counted, amounts, f)),
      ...products,
      options,
    });
  }

  private valuesOf(
    definition: KpiDefinition,
    counted: Record<string, number | null>,
    amounts: Record<string, Value[] | KpiReason>,
    f: Filters,
  ): Value[] {
    const { key } = definition;
    const missing = (reason: KpiReason): Value[] => [{ key, currency: null, value: null, reason }];
    if (definition.unavailable) return missing(definition.unavailable);
    const money = amounts[key];
    if (money !== undefined) {
      if (typeof money === 'string') return missing(money);
      if (money.length > 0) return money;
      // Aucune vente dans une devise choisie est un vrai zéro ; sans devise, rien à dire.
      return f.currency && definition.unit === 'money'
        ? [{ key, currency: f.currency, value: 0, reason: null }]
        : missing('no_data');
    }
    const found = counted[key] ?? null;
    return found === null
      ? missing('no_data')
      : [{ key, currency: null, value: found, reason: null }];
  }

  /** Chaque montant garde sa base et sa devise. */
  private async amounts(f: Filters): Promise<Record<string, Value[] | KpiReason>> {
    const gross = await this.money(sql`
      SELECT currency, coalesce(sum(minor), 0)::bigint AS minor, count(*)::int AS count FROM (
        SELECT o.currency, ${orderMinor(f)} AS minor FROM orders o
         WHERE ${within('o.paid_at', f.from, f.to)} AND o.status <> 'cancelled' AND ${scope(f)}
      ) paid GROUP BY currency ORDER BY currency`);
    const per = (key: string, found: Map<string, Money>, of: (m: Money) => number): Value[] =>
      [...found.values()].map((m) => ({ key, currency: m.currency, value: of(m), reason: null }));
    const common = {
      gross_revenue: per('gross_revenue', gross, (m) => m.minor),
      average_order_value: per('average_order_value', gross, (m) => Math.round(m.minor / m.count)),
    };
    // Un paiement ou un remboursement n'appartient à aucune catégorie.
    if (f.category) {
      return {
        ...common,
        refunded_amount: 'not_by_category',
        net_revenue: 'not_by_category',
        cash_received: 'not_by_category',
        refund_rate: 'not_by_category',
      };
    }
    const refunded = await this.money(sql`
      SELECT r.currency, sum(minor_units(r.amount, r.currency::text))::bigint AS minor,
             count(*)::int AS count
        FROM refund r JOIN payment p ON p.id = r.payment_id JOIN orders o ON o.id = p.order_id
       WHERE r.status = 'succeeded' AND ${within('r.updated_at', f.from, f.to)} AND ${scope(f)}
       GROUP BY r.currency ORDER BY r.currency`);
    const cash = await this.money(sql`
      SELECT p.currency, sum(minor_units(p.amount, p.currency::text))::bigint AS minor,
             count(*)::int AS count
        FROM payment p JOIN orders o ON o.id = p.order_id
       WHERE ${within('p.paid_at', f.from, f.to)} AND ${scope(f)}
       GROUP BY p.currency ORDER BY p.currency`);
    const currencies = [...new Set([...gross.keys(), ...refunded.keys()])].sort();
    return {
      ...common,
      refunded_amount: per('refunded_amount', refunded, (m) => m.minor),
      cash_received: per('cash_received', cash, (m) => m.minor),
      net_revenue: currencies.map((currency) => ({
        key: 'net_revenue',
        currency,
        value: (gross.get(currency)?.minor ?? 0) - (refunded.get(currency)?.minor ?? 0),
        reason: null,
      })),
      refund_rate: currencies.map((currency) => {
        const share = ratio(refunded.get(currency)?.minor ?? 0, gross.get(currency)?.minor ?? 0);
        return {
          key: 'refund_rate',
          currency,
          value: share,
          reason: share === null ? 'no_data' : null,
        };
      }),
    };
  }

  private async activity(f: Filters): Promise<Record<string, number | null>> {
    const [created] = await this.rows<{ total: number; b2b: number }>(sql`
      SELECT count(*)::int AS total, count(*) FILTER (WHERE ${B2B})::int AS b2b
        FROM orders o WHERE ${within('o.created_at', f.from, f.to)} AND ${scope(f)}`);
    const reached = await this.rows<{ status: string; n: number }>(sql`
      SELECT e.to_status AS status, count(DISTINCT e.order_id)::int AS n
        FROM order_status_event e JOIN orders o ON o.id = e.order_id
       WHERE ${within('e.occurred_at', f.from, f.to)} AND ${scope(f)}
         AND e.to_status IN ('confirmed', 'processing', 'shipped', 'delivered')
       GROUP BY e.to_status`);
    const at = (status: string) => reached.find((r) => r.status === status)?.n ?? 0;
    return {
      orders_created: created!.total,
      orders_b2b: created!.b2b,
      orders_b2c: created!.total - created!.b2b,
      orders_confirmed: at('confirmed'),
      orders_processing: at('processing'),
      orders_shipped: at('shipped'),
      orders_delivered: at('delivered'),
    };
  }

  private async operations(f: Filters): Promise<Record<string, number | null>> {
    const [found] = await this.rows<Record<string, string | number | null>>(sql`
      SELECT
        (SELECT count(*)::int FROM orders o
          WHERE o.status IN ('pending_payment', 'payment_processing') AND ${scope(f)})
          AS payments_pending,
        (SELECT count(*)::int FROM payment p JOIN orders o ON o.id = p.order_id
          WHERE p.status = 'failed' AND ${within('p.created_at', f.from, f.to)} AND ${scope(f)})
          AS payments_failed,
        (SELECT count(*)::int FROM refund r JOIN payment p ON p.id = r.payment_id
          JOIN orders o ON o.id = p.order_id
          WHERE r.status = 'succeeded' AND ${within('r.updated_at', f.from, f.to)} AND ${scope(f)})
          AS refunds_count,
        (SELECT percentile_cont(0.5) WITHIN GROUP
            (ORDER BY extract(epoch FROM s.created_at - o.paid_at) / 3600)
           FROM shipment s JOIN orders o ON o.id = s.order_id
          WHERE o.paid_at IS NOT NULL AND ${within('s.created_at', f.from, f.to)} AND ${scope(f)})
          AS order_to_ship_hours,
        (SELECT percentile_cont(0.5) WITHIN GROUP
            (ORDER BY extract(epoch FROM d.at - s.created_at) / 86400)
           FROM shipment s JOIN orders o ON o.id = s.order_id
           JOIN LATERAL (SELECT min(t.occurred_at) AS at FROM tracking_event t
             WHERE t.shipment_id = s.id AND t.status = 'delivered') d ON d.at IS NOT NULL
          WHERE ${within('d.at', f.from, f.to)} AND ${scope(f)}) AS delivery_days,
        (SELECT count(*)::int FROM shipment s JOIN orders o ON o.id = s.order_id
          WHERE s.status NOT IN ('delivered', 'returned') AND s.estimated_to < current_date
            AND ${scope(f)}) AS shipments_late,
        (SELECT count(*)::int FROM shipment s JOIN orders o ON o.id = s.order_id
          WHERE s.status IN ('customs_hold', 'action_required') AND ${scope(f)}) AS customs_actions,
        (SELECT count(*)::int FROM inventory_item
          WHERE reorder_point > 0 AND greatest(0, on_hand - reserved - damaged
            - in_quality_control - safety_stock) <= reorder_point) AS stock_low,
        (SELECT count(*)::int FROM stock_reservation
          WHERE state = 'expired' AND ${within('expires_at', f.from, f.to)}) AS reservations_expired,
        (SELECT count(*)::int FROM quote_request
          WHERE ${effectiveStatus} IN ('submitted', 'negotiating')) AS quotes_to_handle,
        (SELECT count(*)::int FROM quote_request
          WHERE quote_request.status IN ('sent', 'negotiating') AND (
            SELECT r.valid_until FROM quote_revision r
             WHERE r.quote_id = quote_request.id AND r.sent_at IS NOT NULL
             ORDER BY r.revision_no DESC LIMIT 1
          ) BETWEEN now() AND now() + interval '7 days') AS quotes_expiring,
        (SELECT count(*)::int FROM dispute WHERE status <> 'closed') AS tickets_open,
        (SELECT count(*)::int FROM dispute t LEFT JOIN orders b ON b.id = t.order_id
          WHERE t.status <> 'closed'
            AND t.created_at + make_interval(hours => CASE t.priority
                  WHEN 'critical' THEN ${SLA_HOURS.critical}::int
                  WHEN 'high' THEN ${SLA_HOURS.high}::int
                  WHEN 'normal' THEN ${SLA_HOURS.normal}::int
                  ELSE ${SLA_HOURS.low}::int END) < now()
            AND NOT EXISTS (SELECT 1 FROM dispute_message m
              WHERE m.dispute_id = t.id AND NOT m.internal AND m.author_id IS NOT NULL
                AND m.author_id IS DISTINCT FROM b.user_id)) AS tickets_overdue,
        (SELECT count(*)::int FROM email_delivery WHERE status IN ('pending', 'failed'))
          AS emails_waiting,
        (SELECT count(*)::int FROM email_delivery WHERE status = 'dead') AS emails_dead,
        (SELECT count(*)::int FROM outbox_event WHERE state = 'dead') AS events_dead`);
    const [stock] = await this.rows<{ total: number; out: number }>(sql`
      SELECT count(*)::int AS total, count(*) FILTER (WHERE left_over = 0)::int AS out FROM (
        SELECT sum(greatest(0, i.on_hand - i.reserved - i.damaged - i.in_quality_control
                 - i.safety_stock)) AS left_over
          FROM inventory_item i
          JOIN product_variant v ON v.id = i.variant_id AND v.is_active
          JOIN product p ON p.id = v.product_id AND p.status = 'published'
         GROUP BY v.id) levels`);
    const counted = Object.fromEntries(
      Object.entries(found!).map(([key, n]) => [key, n === null ? null : Number(n)]),
    );
    const { order_to_ship_hours: hours, delivery_days: days } = counted;
    return {
      ...counted,
      order_to_ship_hours: hours == null ? null : round(hours, 1),
      delivery_days: days == null ? null : round(days, 1),
      stock_out: stock!.out,
      stockout_rate: ratio(stock!.out, stock!.total),
    };
  }

  /** Quantités payées sur la période et sur celle, de même durée, qui la précède. */
  private async products(f: Filters) {
    const length = Date.parse(f.to) - Date.parse(f.from) + DAY_MS;
    const before = new Date(Date.parse(f.from) - length).toISOString().slice(0, 10);
    const current = within('o.paid_at', f.from, f.to);
    const category = f.category
      ? sql`AND EXISTS (SELECT 1 FROM product p JOIN category c ON c.id = p.category_id
              WHERE p.id = v.product_id AND (c.id = ${f.category} OR c.parent_id = ${f.category}))`
      : sql``;
    const sold = sql`
      SELECT l.sku, coalesce(max(l.snapshot ->> 'name'), l.sku) AS name,
             coalesce(sum(l.qty) FILTER (WHERE ${current}), 0)::int AS quantity,
             coalesce(sum(l.qty) FILTER (WHERE NOT (${current})), 0)::int AS previous
        FROM order_line l JOIN orders o ON o.id = l.order_id
        JOIN product_variant v ON v.id = l.variant_id
       WHERE ${within('o.paid_at', before, f.to)} AND o.status <> 'cancelled'
         AND ${scope({ ...f, category: undefined })} ${category}
       GROUP BY l.sku`;
    type Row = z.infer<typeof product>;
    const [topProducts, decliningProducts] = await Promise.all([
      this.rows<Row>(sql`SELECT * FROM (${sold}) s WHERE quantity > 0
        ORDER BY quantity DESC, sku LIMIT 5`),
      this.rows<Row>(sql`SELECT * FROM (${sold}) s WHERE quantity < previous
        ORDER BY previous - quantity DESC, sku LIMIT 5`),
    ]);
    return { topProducts, decliningProducts };
  }

  private async options(locale: (typeof LOCALES)[number]) {
    const used = await this.rows<{ country: string; currency: string }>(sql`
      SELECT DISTINCT destination_country AS country, currency FROM orders`);
    const categories = await this.rows<{ id: string; name: string }>(sql`
      SELECT c.id, t.name FROM category c
        JOIN category_translation t ON t.category_id = c.id AND t.locale = ${locale}
       ORDER BY t.name LIMIT 200`);
    const unique = (list: string[]) => [...new Set(list)].sort();
    return {
      countries: unique(used.map((r) => r.country)),
      currencies: unique(used.map((r) => r.currency)),
      categories,
    };
  }

  @RequirePermission('analytics', 'read')
  @Get('series')
  async series(@Query() query: unknown, @Req() request: Request) {
    const f = period.parse(query);
    await this.throttle(request);
    // Une courbe porte une seule devise ; l'euro est la devise de référence.
    const currency = f.currency ?? 'EUR';
    const money = await this.seesAmounts(request);
    const only = { ...f, currency };
    const daily = (select: SQL) => sql`
      SELECT to_char(d, 'YYYY-MM-DD') AS day, coalesce(x.n, 0)::bigint AS n
        FROM generate_series(${f.from}::date, ${f.to}::date, interval '1 day') d
        LEFT JOIN (${select}) x ON x.day = d::date
       ORDER BY d`;
    const gross = await this.rows<{ day: string; n: string }>(
      daily(sql`
        SELECT (o.paid_at AT TIME ZONE 'UTC')::date AS day, sum(${orderMinor(only)}) AS n
          FROM orders o
         WHERE ${within('o.paid_at', f.from, f.to)} AND o.status <> 'cancelled' AND ${scope(only)}
         GROUP BY 1`),
    );
    const cash = f.category
      ? null
      : await this.rows<{ n: string }>(
          daily(sql`
            SELECT (p.paid_at AT TIME ZONE 'UTC')::date AS day,
                   sum(minor_units(p.amount, p.currency::text)) AS n
              FROM payment p JOIN orders o ON o.id = p.order_id
             WHERE ${within('p.paid_at', f.from, f.to)} AND ${scope(only)}
             GROUP BY 1`),
        );
    const created = await this.rows<{ n: string }>(
      daily(sql`
        SELECT (o.created_at AT TIME ZONE 'UTC')::date AS day, count(*) AS n FROM orders o
         WHERE ${within('o.created_at', f.from, f.to)} AND ${scope(f)} GROUP BY 1`),
    );
    return reply(request, series, {
      currency,
      days: gross.map((r) => r.day),
      grossRevenue: money ? gross.map((r) => Number(r.n)) : null,
      cashReceived: money ? (cash?.map((r) => Number(r.n)) ?? null) : null,
      ordersCreated: created.map((r) => Number(r.n)),
    });
  }
}
