// Rapprochement quotidien et contrôle du journal : partagés par l'API et le worker.
import { sql } from 'drizzle-orm';
import type { Database, Transaction } from './client.js';

export interface ProviderMovement {
  readonly reference: string;
  readonly kind: 'payment' | 'refund';
  readonly currency: string;
  readonly minor: number;
}

/**
 * Compare les mouvements d'un jour (UTC). Côté prestataire : ses messages signés,
 * plus son relevé quand il en a un, qui montre aussi un message perdu. Relancer le
 * même jour met les lignes à jour sans créer de second rapprochement ; un écart
 * qui change est rouvert.
 */
export async function reconcileDay(
  db: Database | Transaction,
  day: string,
  {
    provider = 'sandbox',
    startedBy = null as string | null,
    statement = [] as readonly ProviderMovement[],
  } = {},
): Promise<{ runId: string; differences: number }> {
  return db.transaction(async (tx) => {
    const run = await tx.execute<{ id: string }>(sql`
      INSERT INTO payment_reconciliation (day, provider, started_by)
      VALUES (${day}, ${provider}, ${startedBy})
      ON CONFLICT (day, provider) DO UPDATE SET last_run_at = now()
      RETURNING id`);
    const runId = run.rows[0]!.id;
    const within = (column: ReturnType<typeof sql.raw>) =>
      sql`${column} >= ${day}::date::timestamp AT TIME ZONE 'UTC'
        AND ${column} < (${day}::date + 1)::timestamp AT TIME ZONE 'UTC'`;
    // Le relevé date chez le prestataire : la ligne d'ici se cherche aussi par référence.
    const listed = (kind: ProviderMovement['kind']) =>
      sql`SELECT reference FROM statement WHERE kind = ${kind}`;
    await tx.execute(sql`
      WITH statement AS (
        SELECT * FROM jsonb_to_recordset(${JSON.stringify(statement)}::jsonb)
          AS s(reference text, kind text, currency char(3), minor bigint)
      ), internal AS (
        SELECT p.provider_payment_id AS reference, 'payment' AS kind, p.currency, p.order_id,
               minor_units(p.amount, p.currency::text)::bigint AS minor
          FROM payment p
         WHERE p.provider = ${provider} AND p.provider_payment_id IS NOT NULL
           AND (${within(sql.raw('p.paid_at'))}
             OR (p.paid_at IS NOT NULL AND p.provider_payment_id IN (${listed('payment')})))
        UNION ALL
        SELECT r.provider_refund_id, 'refund', r.currency, p.order_id,
               minor_units(r.amount, r.currency::text)::bigint
          FROM refund r JOIN payment p ON p.id = r.payment_id
         WHERE p.provider = ${provider} AND r.status = 'succeeded'
           AND r.provider_refund_id IS NOT NULL AND (${within(sql.raw('r.updated_at'))}
             OR r.provider_refund_id IN (${listed('refund')}))
      ), announced AS (
        -- Un même mouvement annoncé deux fois n'est pas deux encaissements.
        SELECT e.raw_payload -> 'data' ->> 'reference' AS reference,
               split_part(e.type, '.', 1) AS kind,
               (e.raw_payload -> 'data' ->> 'currency')::char(3) AS currency,
               (e.raw_payload -> 'data' ->> 'amountMinor')::bigint AS minor
          FROM payment_event e
         WHERE e.provider = ${provider} AND e.signature_valid
           AND e.type IN ('payment.succeeded', 'refund.succeeded')
           AND ${within(sql.raw('e.received_at'))}
        UNION ALL
        SELECT reference, kind, currency, minor FROM statement
      ), external AS (
        SELECT reference, kind, currency, max(minor) AS minor FROM announced GROUP BY 1, 2, 3
      )
      INSERT INTO payment_reconciliation_line AS line (run_id, reference, kind, currency,
        order_id, internal_minor, provider_minor, difference_minor, status)
      SELECT ${runId}, coalesce(i.reference, x.reference), coalesce(i.kind, x.kind),
             coalesce(i.currency, x.currency), i.order_id, i.minor, x.minor,
             coalesce(x.minor, 0) - coalesce(i.minor, 0),
             CASE WHEN i.reference IS NULL THEN 'missing_internal'
                  WHEN x.reference IS NULL THEN 'missing_provider'
                  WHEN i.minor = x.minor THEN 'matched' ELSE 'variance' END
        FROM internal i FULL OUTER JOIN external x
          ON x.reference = i.reference AND x.kind = i.kind AND x.currency = i.currency
      ON CONFLICT (run_id, reference, kind, currency) DO UPDATE SET
        order_id = excluded.order_id, internal_minor = excluded.internal_minor,
        provider_minor = excluded.provider_minor, difference_minor = excluded.difference_minor,
        status = excluded.status,
        state = CASE WHEN line.difference_minor = excluded.difference_minor
                     THEN line.state ELSE 'open' END,
        proposed_state = CASE WHEN line.difference_minor = excluded.difference_minor
                              THEN line.proposed_state END,
        resolved_at = CASE WHEN line.difference_minor = excluded.difference_minor
                           THEN line.resolved_at END,
        resolved_by = CASE WHEN line.difference_minor = excluded.difference_minor
                           THEN line.resolved_by END`);
    const open = await tx.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM payment_reconciliation_line
       WHERE run_id = ${runId} AND status <> 'matched'`);
    return { runId, differences: open.rows[0]!.n };
  });
}

/**
 * Recalcule chaque empreinte et chaque lien du journal.
 * shortcut: parcourt tout le journal, à découper par plage au-delà du million d'entrées.
 */
export async function verifyAuditChain(
  db: Database | Transaction,
): Promise<{ checked: number; brokenAtId: number | null }> {
  const found = await db.execute<{ checked: number; broken: string | null }>(sql`
    SELECT count(*)::int AS checked,
           min(id) FILTER (WHERE entry_hash <> audit_entry_hash(entry)
             OR prev_hash IS DISTINCT FROM expected) AS broken
      FROM (SELECT a.id, a.entry_hash, a.prev_hash, a AS entry,
                   lag(a.entry_hash) OVER (ORDER BY a.id) AS expected
              FROM audit_log a) chain`);
  const { checked, broken } = found.rows[0]!;
  return { checked, brokenAtId: broken === null ? null : Number(broken) };
}
