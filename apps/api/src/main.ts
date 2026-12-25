import { createDb, createPool } from '@fanours/db';
import { createLogger } from '@fanours/observability';
import { Redis } from 'ioredis';
import { loadConfig } from './common/config.js';
import { unconfiguredMailer } from './common/mailer.js';
import { createApp } from './create-app.js';

const { app: config, databaseUrl, redisUrl } = loadConfig(process.env);
const logger = createLogger('api', config.appEnv, config.logHashKey);
const app = await createApp({
  config,
  logger,
  db: createDb(createPool(databaseUrl)),
  redis: new Redis(redisUrl),
  mailer: unconfiguredMailer(logger),
});
await app.listen(Number(process.env['PORT'] ?? 4000), '0.0.0.0');
