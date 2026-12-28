import { parseEnv } from '@fanours/config';
import { assertStatementTimeout, createDb, createPool } from '@fanours/db';
import { createLogger } from '@fanours/observability';
import { stripeFromEnv } from '@fanours/payment';
import { Redis } from 'ioredis';
import { logged, mailerFor } from './mail.js';
import { createJobs, startJobs } from './worker.js';

const env = parseEnv(process.env);
const logger = createLogger('worker', env.APP_ENV, env.LOG_HASH_KEY);
const pool = createPool(env.DATABASE_URL);
if (env.APP_ENV === 'staging' || env.APP_ENV === 'production') await assertStatementTimeout(pool);
// Redis coupé : échouer vite plutôt que garder la transaction du relais ouverte.
const redis = new Redis(env.REDIS_URL, { enableOfflineQueue: false, maxRetriesPerRequest: 1 });
redis.on('error', () => logger.error({}, 'redis.unavailable'));
await new Promise<void>((resolve) => redis.once('ready', () => resolve()));

const stop = startJobs(
  createJobs(
    createDb(pool),
    redis,
    logged(mailerFor(env, process.env['MAIL_DIR']), logger),
    env.APP_BASE_URL,
    stripeFromEnv({
      appEnv: env.APP_ENV,
      provider: env.PAYMENT_PROVIDER,
      apiKey: env.PAYMENT_API_KEY,
      webhookSecret: env.PAYMENT_WEBHOOK_SECRET,
    }),
  ),
  logger,
);
logger.info({}, 'worker.started');

let closing = false;
const shutdown = async () => {
  if (closing) return;
  closing = true;
  await stop();
  redis.disconnect();
  await pool.end();
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
