// File d'e-mails : essais espacés, puis mise à l'écart (`dead`) pour réémission manuelle.
import { and, asc, eq, inArray, lte, sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { backoffMs } from './outbox.js';
import { emailDelivery } from './schema-commerce.js';

export const MAX_EMAIL_ATTEMPTS = 5;

export type EmailJob = typeof emailDelivery.$inferSelect;

/**
 * Envoie les e-mails échus. L'envoi précède le COMMIT : « au moins une fois ».
 * `SKIP LOCKED` : deux workers ne prennent pas le même message.
 */
export async function deliverEmails(
  database: Database,
  send: (job: EmailJob) => Promise<void>,
  limit = 20,
): Promise<number> {
  return database.transaction(async (tx) => {
    const due = await tx
      .select()
      .from(emailDelivery)
      .where(
        and(
          inArray(emailDelivery.status, ['pending', 'failed']),
          lte(emailDelivery.nextAttemptAt, sql`now()`),
        ),
      )
      .orderBy(asc(emailDelivery.nextAttemptAt))
      .limit(limit)
      .for('update', { skipLocked: true });
    let sent = 0;
    for (const job of due) {
      try {
        await send(job);
        await tx
          .update(emailDelivery)
          .set({ status: 'sent', sentAt: sql`now()`, lastError: null })
          .where(eq(emailDelivery.id, job.id));
        sent += 1;
      } catch (error) {
        const attempts = job.attempts + 1;
        await tx
          .update(emailDelivery)
          .set({
            status: attempts >= MAX_EMAIL_ATTEMPTS ? 'dead' : 'failed',
            attempts,
            // Minutes plutôt que secondes : un fournisseur en panne le reste un moment.
            nextAttemptAt: new Date(Date.now() + backoffMs(attempts) * 30),
            // Le nom seul : un message peut recopier une adresse.
            lastError: error instanceof Error ? error.name : 'unknown',
          })
          .where(eq(emailDelivery.id, job.id));
      }
    }
    return sent;
  });
}
