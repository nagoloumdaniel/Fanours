import { and, asc, eq, inArray, lte, sql } from 'drizzle-orm';
import type { Database, Transaction } from './client.js';
import { consumedEvent, outboxEvent } from './schema.js';

export interface OutboxEventInput {
  readonly eventType: string;
  readonly eventVersion?: number;
  readonly aggregateType: string;
  readonly aggregateId: string;
  /** Identifiants et valeurs métier seulement : jamais de donnée personnelle ni de secret. */
  readonly payload: Record<string, unknown>;
  readonly correlationId: string;
  /** Deux écritures du même fait portent la même clé : la seconde est ignorée. */
  readonly idempotencyKey: string;
}

export type OutboxRecord = typeof outboxEvent.$inferSelect;

/** À appeler dans la transaction de l'écriture métier. Aucun appel réseau. */
export async function appendOutboxEvent(tx: Transaction, event: OutboxEventInput): Promise<void> {
  await tx.insert(outboxEvent).values(event).onConflictDoNothing({
    target: outboxEvent.idempotencyKey,
  });
}

/** Exécute `effect` au plus une fois par consommateur, dans la même transaction que la trace. */
export async function consumeOnce(
  database: Database,
  eventId: string,
  consumer: string,
  effect: (tx: Transaction) => Promise<void>,
): Promise<'processed' | 'skipped'> {
  return database.transaction(async (tx) => {
    const inserted = await tx
      .insert(consumedEvent)
      .values({ eventId, consumer })
      .onConflictDoNothing()
      .returning({ eventId: consumedEvent.eventId });
    if (inserted.length === 0) return 'skipped';
    await effect(tx);
    return 'processed';
  });
}

export const MAX_ATTEMPTS = 8;

/** 2 s, 4 s, 8 s… plafonné à 15 min, avec au plus 20 % d'aléa. */
export function backoffMs(attempt: number, random: () => number = Math.random): number {
  const delay = Math.min(1000 * 2 ** attempt, 900_000);
  return Math.round(delay * (1 + random() * 0.2));
}

/**
 * Publie les événements échus. `SKIP LOCKED` : plusieurs relais ne prennent pas
 * le même. La publication précède le COMMIT, elle est donc « au moins une fois » :
 * les consommateurs passent par `consumeOnce`.
 */
export async function relayOutbox(
  database: Database,
  publish: (event: OutboxRecord) => Promise<void>,
  limit = 50,
): Promise<{ published: number; failed: number }> {
  return database.transaction(async (tx) => {
    const due = await tx
      .select()
      .from(outboxEvent)
      .where(
        and(
          inArray(outboxEvent.state, ['pending', 'failed']),
          lte(outboxEvent.availableAt, sql`now()`),
        ),
      )
      .orderBy(asc(outboxEvent.availableAt))
      .limit(limit)
      .for('update', { skipLocked: true });

    let published = 0;
    for (const event of due) {
      try {
        await publish(event);
        await tx
          .update(outboxEvent)
          .set({ state: 'published', publishedAt: sql`now()`, lastError: null })
          .where(eq(outboxEvent.id, event.id));
        published += 1;
      } catch (error) {
        const attempts = event.attempts + 1;
        await tx
          .update(outboxEvent)
          .set({
            state: attempts >= MAX_ATTEMPTS ? 'dead' : 'failed',
            attempts,
            availableAt: new Date(Date.now() + backoffMs(attempts)),
            // Le nom seul : un message peut recopier des données.
            lastError: error instanceof Error ? error.name : 'unknown',
          })
          .where(eq(outboxEvent.id, event.id));
      }
    }
    return { published, failed: due.length - published };
  });
}
