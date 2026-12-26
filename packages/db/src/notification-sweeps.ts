// Déclencheurs sans requête : le worker les cherche. Une clé par fait, donc rejouables.
import type { TriggerId } from '@fanours/domain';
import { sql, type SQL } from 'drizzle-orm';
import type { Database, Transaction } from './client.js';
import { emailUser } from './notify.js';

interface Found extends Record<string, unknown> {
  readonly user_id: string;
  readonly key: string;
  readonly path: string;
  readonly reference: string;
}

async function tell(db: Database, type: TriggerId, query: SQL): Promise<number> {
  return db.transaction(async (tx: Transaction) => {
    const { rows } = await tx.execute<Found>(query);
    for (const row of rows) {
      await emailUser(tx, row.user_id, type, `${type}:${row.key}`, {
        path: row.path,
        reference: row.reference,
      });
    }
    return rows.length;
  });
}

/** Déjà prévenu : la clé existe, inutile de relire la ligne à chaque tour. */
const unsent = (type: TriggerId, key: SQL) =>
  sql`NOT EXISTS (SELECT 1 FROM notification n WHERE n.dedupe_key = ${`${type}:`} || ${key})`;

export async function sweepNotifications(db: Database): Promise<number> {
  const lateKey = sql`s.id::text`;
  const late = await tell(
    db,
    'shipment_delayed',
    sql`SELECT o.user_id, ${lateKey} AS key, 'commandes/' || o.id || '/suivi' AS path,
               o.number AS reference
          FROM shipment s JOIN orders o ON o.id = s.order_id
         WHERE s.status NOT IN ('delivered', 'returned') AND s.estimated_to < current_date
           AND ${unsent('shipment_delayed', lateKey)}
         LIMIT 100`,
  );

  const offerKey = sql`r.quote_id || ':' || r.revision_no`;
  const expired = await tell(
    db,
    'quote_expired',
    sql`SELECT q.user_id, ${offerKey} AS key, 'devis/' || q.id AS path, q.number AS reference
          FROM quote_request q
          JOIN LATERAL (SELECT quote_id, revision_no, valid_until FROM quote_revision
                         WHERE quote_id = q.id AND sent_at IS NOT NULL
                         ORDER BY revision_no DESC LIMIT 1) r ON true
         WHERE q.status IN ('sent', 'negotiating') AND r.valid_until <= now()
           AND r.valid_until > now() - interval '7 days'
           AND ${unsent('quote_expired', offerKey)}
         LIMIT 100`,
  );

  // Équipe : une alerte par article, par personne et par jour.
  const stockKey = sql`i.id || ':' || current_date || ':' || u.user_id`;
  const low = await tell(
    db,
    'stock_low',
    sql`SELECT u.user_id, ${stockKey} AS key, 'admin/stock' AS path,
               v.sku || ' · ' || w.code AS reference
          FROM inventory_item i
          JOIN product_variant v ON v.id = i.variant_id
          JOIN warehouse w ON w.id = i.warehouse_id
          CROSS JOIN (SELECT DISTINCT user_id FROM user_role
                       WHERE role_code IN ('catalog_manager', 'logistics_operator')) u
         WHERE i.reorder_point > 0 AND greatest(0, i.on_hand - i.reserved - i.damaged
                 - i.in_quality_control - i.safety_stock) <= i.reorder_point
           AND ${unsent('stock_low', stockKey)}
         LIMIT 200`,
  );

  const faultKey = sql`current_date || ':' || u.user_id`;
  const faults = await tell(
    db,
    'integration_error',
    sql`SELECT u.user_id, ${faultKey} AS key, 'admin/analytics' AS path,
               (f.emails + f.events)::text AS reference
          FROM (SELECT
                 (SELECT count(*) FROM email_delivery WHERE status = 'dead'
                    AND template_key <> 'integration_error'
                    AND next_attempt_at > now() - interval '1 day')::int AS emails,
                 (SELECT count(*) FROM outbox_event WHERE state = 'dead'
                    AND available_at > now() - interval '1 day')::int AS events) f
          CROSS JOIN (SELECT DISTINCT user_id FROM user_role WHERE role_code = 'super_admin') u
         WHERE f.emails + f.events > 0 AND ${unsent('integration_error', faultKey)}`,
  );

  return late + expired + low + faults;
}
