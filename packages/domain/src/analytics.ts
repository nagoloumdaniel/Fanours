// Indicateurs de la vue globale (cahier §16.2) : une définition par chiffre.
// Le nom et la formule de chacun sont traduits sous `kpi.<clé>` et `kpi.<clé>.formula`.

export const KPI_GROUPS = [
  'activity',
  'revenue',
  'payments',
  'stock',
  'quotes',
  'logistics',
  'support',
  'integrations',
] as const;
export type KpiGroup = (typeof KPI_GROUPS)[number];

export type KpiUnit = 'money' | 'count' | 'percent' | 'hours' | 'days';

/** Deux montants de bases différentes ne s'additionnent jamais. */
export type KpiBasis = 'orders_paid' | 'payments_received' | 'refunds_paid';

/** Pourquoi un chiffre n'existe pas. Rien n'est estimé à sa place. */
export type KpiReason =
  | 'cost_data'
  | 'analytics_provider'
  | 'no_chargeback_source'
  | 'no_alert_source'
  | 'not_by_category'
  | 'no_data';

export interface KpiDefinition {
  readonly key: string;
  readonly group: KpiGroup;
  readonly unit: KpiUnit;
  /** Champ qui place l'événement dans la période ; `now` = état au moment de la lecture. */
  readonly recognition: string;
  readonly sources: readonly string[];
  readonly basis?: KpiBasis;
  /** Toujours indisponible : aucune source n'existe. */
  readonly unavailable?: KpiReason;
}

const kpi = (
  key: string,
  group: KpiGroup,
  unit: KpiUnit,
  recognition: string,
  sources: string,
  extra: Partial<Pick<KpiDefinition, 'basis' | 'unavailable'>> = {},
): KpiDefinition => ({
  key,
  group,
  unit,
  recognition,
  sources: sources ? sources.split(' ') : [],
  ...extra,
});

export const KPI_DEFINITIONS: readonly KpiDefinition[] = [
  kpi('orders_created', 'activity', 'count', 'orders.created_at', 'orders'),
  kpi('orders_confirmed', 'activity', 'count', 'order_status_event.occurred_at', 'orders'),
  kpi('orders_processing', 'activity', 'count', 'order_status_event.occurred_at', 'orders'),
  kpi('orders_shipped', 'activity', 'count', 'order_status_event.occurred_at', 'orders'),
  kpi('orders_delivered', 'activity', 'count', 'order_status_event.occurred_at', 'orders'),
  kpi('orders_b2b', 'activity', 'count', 'orders.created_at', 'orders business_account'),
  kpi('orders_b2c', 'activity', 'count', 'orders.created_at', 'orders business_account'),

  kpi('gross_revenue', 'revenue', 'money', 'orders.paid_at', 'orders order_line', {
    basis: 'orders_paid',
  }),
  kpi('refunded_amount', 'revenue', 'money', 'refund.updated_at', 'refund', {
    basis: 'refunds_paid',
  }),
  kpi('net_revenue', 'revenue', 'money', 'orders.paid_at / refund.updated_at', 'orders refund'),
  kpi('cash_received', 'revenue', 'money', 'payment.paid_at', 'payment', {
    basis: 'payments_received',
  }),
  kpi('average_order_value', 'revenue', 'money', 'orders.paid_at', 'orders order_line'),
  kpi('refund_rate', 'revenue', 'percent', 'orders.paid_at / refund.updated_at', 'orders refund'),
  kpi('gross_margin', 'revenue', 'percent', 'orders.paid_at', '', { unavailable: 'cost_data' }),
  kpi('conversion_rate', 'revenue', 'percent', 'orders.created_at', '', {
    unavailable: 'analytics_provider',
  }),

  kpi('payments_pending', 'payments', 'count', 'now', 'orders'),
  kpi('payments_failed', 'payments', 'count', 'payment.created_at', 'payment'),
  kpi('refunds_count', 'payments', 'count', 'refund.updated_at', 'refund'),
  kpi('payments_disputed', 'payments', 'count', 'payment.created_at', '', {
    unavailable: 'no_chargeback_source',
  }),

  kpi('stock_low', 'stock', 'count', 'now', 'inventory_item'),
  kpi('stock_out', 'stock', 'count', 'now', 'inventory_item product_variant'),
  kpi('stockout_rate', 'stock', 'percent', 'now', 'inventory_item product_variant'),
  kpi(
    'reservations_expired',
    'stock',
    'count',
    'stock_reservation.expires_at',
    'stock_reservation',
  ),

  kpi('quotes_to_handle', 'quotes', 'count', 'now', 'quote_request'),
  kpi('quotes_expiring', 'quotes', 'count', 'now', 'quote_request quote_revision'),

  kpi('order_to_ship_hours', 'logistics', 'hours', 'shipment.created_at', 'orders shipment'),
  kpi(
    'delivery_days',
    'logistics',
    'days',
    'tracking_event.occurred_at',
    'shipment tracking_event',
  ),
  kpi('shipments_late', 'logistics', 'count', 'now', 'shipment'),
  kpi('customs_actions', 'logistics', 'count', 'now', 'shipment'),

  kpi('tickets_open', 'support', 'count', 'now', 'dispute'),
  kpi('tickets_overdue', 'support', 'count', 'now', 'dispute dispute_message'),

  kpi('emails_waiting', 'integrations', 'count', 'now', 'email_delivery'),
  kpi('emails_dead', 'integrations', 'count', 'now', 'email_delivery'),
  kpi('events_dead', 'integrations', 'count', 'now', 'outbox_event'),
  kpi('security_alerts', 'integrations', 'count', 'now', '', { unavailable: 'no_alert_source' }),
];

/** Indicateurs tracés jour par jour. */
export const KPI_SERIES = ['gross_revenue', 'cash_received', 'orders_created'] as const;
export type KpiSeriesKey = (typeof KPI_SERIES)[number];

/** Groupes auxquels les filtres s'appliquent ; les autres montrent l'état du moment. */
export const FILTERED_GROUPS: readonly KpiGroup[] = [
  'activity',
  'revenue',
  'payments',
  'logistics',
];
