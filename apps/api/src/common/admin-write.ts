import type { Transaction } from '@fanours/db';
import type { Request } from 'express';
import { authOf } from '../modules/auth/auth.controller.js';
import { writeAudit } from './audit.js';
import type { AppDeps } from './deps.js';
import { clientOf } from './http.js';

export interface AuditTarget {
  readonly action: string;
  readonly objectType: string;
  readonly metadata?: Record<string, unknown>;
}

/** Écriture d'administration : l'effet et sa trace d'audit dans une seule transaction. */
export async function adminWrite<T extends { id: string }>(
  deps: AppDeps,
  request: Request,
  target: AuditTarget,
  effect: (tx: Transaction) => Promise<T>,
): Promise<T> {
  const client = clientOf(request, deps.config.logHashKey);
  const actorId = authOf(request).userId;
  return deps.db.transaction(async (tx) => {
    const result = await effect(tx);
    // En dernier : le chaînage du journal verrouille jusqu'au COMMIT.
    await writeAudit(tx, {
      ...target,
      objectId: result.id,
      actorId,
      ipHash: client.ipHash,
      correlationId: client.correlationId,
    });
    return result;
  });
}
