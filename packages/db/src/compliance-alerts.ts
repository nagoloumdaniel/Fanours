// Alertes adressées à la conformité : une règle terminée ou à revoir ne s'applique jamais en silence.
import { and, eq, sql } from 'drizzle-orm';
import type { Database, Transaction } from './client.js';
import { appendOutboxEvent } from './outbox.js';
import { complianceAlert, tradeRule, tradeRuleVersion } from './schema-compliance.js';

export interface ComplianceAlertInput {
  readonly ruleId: string;
  readonly kind: 'expired_rule' | 'review_due';
  readonly severity: 'warning' | 'blocker';
}

/** Sans effet si une alerte du même motif est déjà ouverte. Renvoie le nombre créé. */
export async function raiseComplianceAlerts(
  database: Database,
  alerts: readonly ComplianceAlertInput[],
  correlationId: string,
): Promise<number> {
  if (alerts.length === 0) return 0;
  return database.transaction(async (tx: Transaction) => {
    const created = await tx
      .insert(complianceAlert)
      .values([...alerts])
      .onConflictDoNothing()
      .returning();
    for (const alert of created) {
      await appendOutboxEvent(tx, {
        eventType: 'compliance.alert_raised',
        aggregateType: 'trade_rule',
        aggregateId: alert.ruleId,
        payload: { alertId: alert.id, kind: alert.kind, severity: alert.severity },
        correlationId,
        idempotencyKey: `compliance.alert:${alert.id}`,
      });
    }
    return created.length;
  });
}

/** Balayage périodique : règles actives sans version applicable ou à revoir. */
export async function sweepTradeRules(database: Database, correlationId: string): Promise<number> {
  const v = tradeRuleVersion;
  const rows = await database
    .select({
      ruleId: tradeRule.id,
      ruleType: tradeRule.ruleType,
      inForce: sql<boolean>`bool_or(${v.validFrom} <= now() AND (${v.validTo} IS NULL OR ${v.validTo} > now()))`,
      ended: sql<boolean>`bool_or(${v.validTo} <= now())`,
      late: sql<boolean>`coalesce(bool_or(${v.reviewDueAt} <= now() AND ${v.validFrom} <= now()
        AND (${v.validTo} IS NULL OR ${v.validTo} > now())), false)`,
    })
    .from(tradeRule)
    .innerJoin(v, eq(v.tradeRuleId, tradeRule.id))
    .where(and(eq(tradeRule.isActive, true)))
    .groupBy(tradeRule.id);

  const alerts = rows.flatMap((row): ComplianceAlertInput[] => {
    if (!row.inForce && row.ended) {
      const blocking = row.ruleType === 'prohibition' || row.ruleType === 'license';
      return [
        { ruleId: row.ruleId, kind: 'expired_rule', severity: blocking ? 'blocker' : 'warning' },
      ];
    }
    return row.late ? [{ ruleId: row.ruleId, kind: 'review_due', severity: 'warning' }] : [];
  });
  return raiseComplianceAlerts(database, alerts, correlationId);
}
