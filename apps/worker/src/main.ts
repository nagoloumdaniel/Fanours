import { parseEnv } from '@fanours/config';
import { createDb, createPool } from '@fanours/db';
import { createLogger } from '@fanours/observability';
import { Redis } from 'ioredis';
import { mailerFor } from './mail.js';
import { createJobs, startJobs } from './worker.js';

const env = parseEnv(process.env);
const logger = createLogger('worker', env.APP_ENV, env.LOG_HASH_KEY);
const pool = createPool(env.DATABASE_URL);
// Redis coupé : échouer vite plutôt que garder la transaction du relais ouverte.
const redis = new Redis(env.REDIS_URL, { enableOfflineQueue: false, maxRetriesPerRequest: 1 });
redis.on('error', () => logger.error({}, 'redis.unavailable'));
await new Promise<void>((resolve) => redis.once('ready', () => resolve()));

const stop = startJobs(
  createJobs(
    createDb(pool),
    redis,
    mailerFor(env.APP_ENV, process.env['MAIL_DIR']),
    env.APP_BASE_URL,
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
