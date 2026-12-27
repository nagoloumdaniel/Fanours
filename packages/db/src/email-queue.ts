// File d'e-mails : essais espacés, puis mise à l'écart (`dead`) pour réémission manuelle.
import { and, asc, eq, inArray, lte, sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { backoffMs } from './outbox.js';
import { emailDelivery } from './schema-commerce.js';

export const MAX_EMAIL_ATTEMPTS = 5;

export type EmailJob = typeof emailDelivery.$inferSelect;

/** Débit dépassé chez le fournisseur : le message n'y est pour rien. */
const THROTTLED = 'EmailSendFailed_429';
const THROTTLE_MS = 60_000;

/**
 * Envoie les e-mails échus, une transaction par message : un envoi lent ne retient
 * que sa ligne. L'envoi précède le COMMIT : « au moins une fois ».
 * `SKIP LOCKED` : deux workers ne prennent pas le même message.
 */
export async function deliverEmails(
  database: Database,
  send: (job: EmailJob) => Promise<void>,
  limit = 20,
): Promise<number> {
  let sent = 0;
  for (let handled = 0; handled < limit; handled += 1) {
    const outcome = await deliverOne(database, send);
    // Freiné : inutile d'insister avant le prochain tour.
    if (outcome === 'empty' || outcome === 'throttled') break;
    if (outcome === 'sent') sent += 1;
  }
  return sent;
}

function deliverOne(database: Database, send: (job: EmailJob) => Promise<void>) {
  return database.transaction(async (tx) => {
    const [job] = await tx
      .select()
      .from(emailDelivery)
      .where(
        and(
          inArray(emailDelivery.status, ['pending', 'failed']),
          lte(emailDelivery.nextAttemptAt, sql`now()`),
        ),
      )
      .orderBy(asc(emailDelivery.nextAttemptAt))
      .limit(1)
      .for('update', { skipLocked: true });
    if (!job) return 'empty';
    try {
      await send(job);
      await tx
        .update(emailDelivery)
        .set({ status: 'sent', sentAt: sql`now()`, lastError: null })
        .where(eq(emailDelivery.id, job.id));
      return 'sent';
    } catch (error) {
      // Le nom seul : un message peut recopier une adresse.
      const lastError = error instanceof Error ? error.name : 'unknown';
      const throttled = lastError === THROTTLED;
      const attempts = job.attempts + (throttled ? 0 : 1);
      await tx
        .update(emailDelivery)
        .set({
          status: attempts >= MAX_EMAIL_ATTEMPTS ? 'dead' : 'failed',
          attempts,
          // Minutes plutôt que secondes : un fournisseur en panne le reste un moment.
          nextAttemptAt: new Date(
            Date.now() + (throttled ? THROTTLE_MS : backoffMs(attempts) * 30),
          ),
          lastError,
        })
        .where(eq(emailDelivery.id, job.id));
      return throttled ? 'throttled' : 'failed';
    }
  });
}
