import type { Database } from '@fanours/db';
import type { Logger } from '@fanours/observability';
import type { Redis } from 'ioredis';
import type { AppConfig } from './config.js';
import type { Mailer } from './mailer.js';

export interface AppDeps {
  readonly config: AppConfig;
  readonly db: Database;
  readonly redis: Redis;
  readonly mailer: Mailer;
  readonly logger: Logger;
}

export const DEPS = Symbol('AppDeps');
