import { assertStatementTimeout, createDb, createPool } from '@fanours/db';
import { resendSender } from '@fanours/mail';
import { createLogger } from '@fanours/observability';
import { Redis } from 'ioredis';
import { loadConfig } from './common/config.js';
import { providerMailer, unconfiguredMailer } from './common/mailer.js';
import { createApp } from './create-app.js';

const { app: config, databaseUrl, redisUrl } = loadConfig(process.env);
const logger = createLogger('api', config.appEnv, config.logHashKey);
const pool = createPool(databaseUrl);
if (config.appEnv === 'staging' || config.appEnv === 'production') {
  await assertStatementTimeout(pool);
}
const app = await createApp({
  config,
  logger,
  db: createDb(pool),
  redis: new Redis(redisUrl),
  mailer: config.email ? providerMailer(resendSender(config.email)) : unconfiguredMailer(logger),
});
await app.listen(Number(process.env['PORT'] ?? 4000), '0.0.0.0');
