import { auditLog, type Database, type Transaction } from '@fanours/db';
import { redact } from '@fanours/observability';

export interface AuditEvent {
  readonly action: string;
  readonly objectType: string;
  readonly objectId: string;
  readonly correlationId: string;
  readonly actorId?: string | undefined;
  readonly ipHash?: string | undefined;
  readonly result?: 'success' | 'failure' | 'denied';
  readonly metadata?: Record<string, unknown>;
}

/**
 * Seul point d'écriture de audit_log. Dans une transaction, l'appeler en
 * dernier : le trigger de chaînage verrouille le journal jusqu'au COMMIT.
 */
export async function writeAudit(db: Database | Transaction, event: AuditEvent): Promise<void> {
  await db.insert(auditLog).values({
    action: event.action,
    objectType: event.objectType,
    objectId: event.objectId,
    correlationId: event.correlationId,
    actorId: event.actorId ?? null,
    ipHash: event.ipHash ?? null,
    result: event.result ?? 'success',
    metadata: redact(event.metadata ?? {}),
  });
}
