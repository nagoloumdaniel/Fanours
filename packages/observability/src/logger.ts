import { createHmac } from 'node:crypto';
import { pino, type DestinationStream } from 'pino';
import { envMatrix, type EnvName } from '@fanours/config';
import { redact } from './redaction.js';

export interface LoggerFields {
  readonly correlation_id?: string;
  readonly trace_id?: string;
  readonly user_id_hash?: string;
  readonly session_id_hash?: string;
  readonly route?: string;
  readonly method?: string;
  readonly status?: number;
  readonly duration_ms?: number;
  readonly order_id?: string;
  readonly event?: string;
  readonly [key: string]: unknown;
}

export function hashIdentifier(value: string, key: string): string {
  return createHmac('sha256', key).update(value).digest('hex').slice(0, 32);
}

export function createLogger(
  service: string,
  env: EnvName,
  logHashKey: string,
  destination?: DestinationStream,
) {
  const base = pino(
    {
      base: { service, env, version: process.env['APP_VERSION'] || '0.1.0' },
      level: envMatrix({ APP_ENV: env }).logLevel,
      timestamp: () => `,"timestamp":"${new Date().toISOString()}"`,
      formatters: {
        level: (label) => ({ level: label }),
      },
      hooks: {
        logMethod(args, method) {
          method.apply(this, args.map((arg) => redact(arg)) as Parameters<typeof method>);
        },
      },
    },
    destination ?? pino.destination({ sync: true }),
  );

  return {
    info(fields: LoggerFields, message?: string) {
      base.info(fields, message);
    },
    warn(fields: LoggerFields, message?: string) {
      base.warn(fields, message);
    },
    error(fields: LoggerFields, message?: string) {
      base.error(fields, message);
    },
    hashUserId(userId: string): string {
      return hashIdentifier(userId, logHashKey);
    },
  };
}

export type Logger = ReturnType<typeof createLogger>;
