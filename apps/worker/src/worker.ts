// Tâches périodiques : publier l'outbox, libérer le stock échu, alerter la conformité.
import { setTimeout as sleep } from 'node:timers/promises';
import {
  deliverEmails,
  expireOrders,
  expireReservations,
  purgeGuestCarts,
  reconcileDay,
  relayOutbox,
  sweepNotifications,
  sweepTradeRules,
  verifyAuditChain,
  type Database,
  type OutboxRecord,
} from '@fanours/db';
import { newCorrelationId, type Logger } from '@fanours/observability';
import type { Stripe } from '@fanours/payment';
import type { Redis } from 'ioredis';
import { composeOrderMail, type Send } from './mail.js';

/** Flux Redis lu par les futurs consommateurs, qui passent par `consumeOnce`. */
export const EVENT_STREAM = 'fanours:events';
const STREAM_LENGTH = 100_000;
const BATCH = 50;

export function publisher(redis: Redis) {
  return async (event: OutboxRecord): Promise<void> => {
    await redis.xadd(
      EVENT_STREAM,
      'MAXLEN',
      '~',
      STREAM_LENGTH,
      '*',
      'id',
      event.id,
      'type',
      event.eventType,
      'version',
      event.eventVersion,
      'aggregateId',
      event.aggregateId,
      'correlationId',
      event.correlationId,
      'payload',
      JSON.stringify(event.payload),
    );
  };
}

export interface Job {
  readonly name: string;
  readonly everyMs: number;
  /** Renvoie le nombre d'éléments traités. */
  readonly run: (correlationId: string) => Promise<number>;
}

/** Battement lu par la sonde de santé : absent, le worker est arrêté ou bloqué. */
export const HEARTBEAT_KEY = 'fanours:worker:heartbeat';
export const HEARTBEAT_TTL_SECONDS = 90;

export function createJobs(
  db: Database,
  redis: Redis,
  send: Send,
  appBaseUrl: string,
  /** Absent : rapprochement du bac à sable, sur ses seuls messages. */
  stripe: Stripe | null = null,
): Job[] {
  return [
    {
      name: 'heartbeat',
      everyMs: 15_000,
      run: async () => {
        await redis.set(HEARTBEAT_KEY, new Date().toISOString(), 'EX', HEARTBEAT_TTL_SECONDS);
        return 0;
      },
    },
    {
      name: 'outbox',
      everyMs: 1_000,
      run: async () => {
        let total = 0;
        for (;;) {
          const { published, failed } = await relayOutbox(db, publisher(redis), BATCH);
          total += published;
          // Un échec attend son délai : inutile d'insister tout de suite.
          if (failed > 0 || published < BATCH) return total;
        }
      },
    },
    {
      name: 'emails',
      everyMs: 5_000,
      run: () => deliverEmails(db, (job) => send(composeOrderMail(job, appBaseUrl))),
    },
    { name: 'notifications', everyMs: 15 * 60_000, run: () => sweepNotifications(db) },
    { name: 'reservations', everyMs: 30_000, run: (id) => expireReservations(db, id) },
    {
      name: 'orders',
      everyMs: 60_000,
      run: (id) =>
        expireOrders(db, id, undefined, async (reference, provider) => {
          if (provider === 'stripe') await stripe?.closeSession(reference);
        }),
    },
    { name: 'guest-carts', everyMs: 60 * 60_000, run: () => purgeGuestCarts(db) },
    { name: 'trade-rules', everyMs: 60 * 60_000, run: (id) => sweepTradeRules(db, id) },
    // La veille, rejouable sans doublon. Renvoie le nombre d'écarts.
    {
      name: 'reconciliation',
      everyMs: 60 * 60_000,
      run: async () => {
        const day = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
        // Stripe en panne : la tâche échoue et reprend, plutôt que de tout croire juste.
        const options = stripe
          ? { provider: 'stripe', statement: await stripe.movements(day) }
          : {};
        return (await reconcileDay(db, day, options)).differences;
      },
    },
    {
      name: 'audit-chain',
      everyMs: 24 * 60 * 60_000,
      run: async () => {
        const { brokenAtId } = await verifyAuditChain(db);
        // Le nom de l'erreur est journalisé par la boucle : c'est l'alerte.
        if (brokenAtId !== null) {
          const broken = new Error('audit chain broken');
          broken.name = 'AuditChainBroken';
          throw broken;
        }
        return 0;
      },
    },
  ];
}

/**
 * Une boucle par tâche, sans chevauchement. Un échec est journalisé et la tâche
 * reprend au tour suivant. La fonction renvoyée attend la fin du travail en cours.
 */
export function startJobs(jobs: readonly Job[], logger: Logger): () => Promise<void> {
  const stop = new AbortController();
  const loops = jobs.map(async (job) => {
    while (!stop.signal.aborted) {
      const correlationId = newCorrelationId();
      try {
        const handled = await job.run(correlationId);
        if (handled > 0) {
          logger.info({ correlation_id: correlationId, job: job.name, handled }, 'job.done');
        }
      } catch (error) {
        // Le nom seul : un message peut recopier des données.
        logger.error(
          {
            correlation_id: correlationId,
            job: job.name,
            error: error instanceof Error ? error.name : 'unknown',
          },
          'job.failed',
        );
      }
      await sleep(job.everyMs, undefined, { signal: stop.signal }).catch(() => undefined);
    }
  });
  return async () => {
    stop.abort();
    await Promise.all(loops);
  };
}
