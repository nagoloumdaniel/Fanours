import { z } from 'zod';

export const ENV_NAMES = ['local', 'test', 'staging', 'production'] as const;

export type EnvName = (typeof ENV_NAMES)[number];

// Pas de `.strict()` : process.env contient toujours des variables système (PATH…).
export const envSchema = z.object({
  APP_ENV: z.enum(ENV_NAMES),
  APP_BASE_URL: z.url(),
  CORS_ORIGINS: z.string().min(1),
  DATABASE_URL: z.url(),
  REDIS_URL: z.url(),
  SESSION_SECRET: z.string().min(32),
  LOG_HASH_KEY: z.string().min(32),
  CONSENT_SECRET: z.string().min(32),
  KMS_KEY_ARN: z.string().min(1),
  EMAIL_PROVIDER: z.string().min(1),
  EMAIL_API_KEY: z.string().min(1),
  PAYMENT_PROVIDER: z.string().min(1),
  PAYMENT_API_KEY: z.string().min(1),
  PAYMENT_WEBHOOK_SECRET: z.string().min(16),
  SHIPPING_PROVIDER: z.string().min(1),
  SHIPPING_API_KEY: z.string().min(1),
  S3_ENDPOINT: z.url(),
  S3_REGION: z.string().min(1),
  S3_BUCKET_PUBLIC: z.string().min(1),
  S3_BUCKET_PRIVATE: z.string().min(1),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
  CDN_BASE_URL: z.url(),
  SENTRY_DSN: z.string(),
  OTEL_EXPORTER_OTLP_ENDPOINT: z.string(),
  ANALYTICS_WRITE_KEY: z.string().min(1),
});

export type Env = z.infer<typeof envSchema>;

export function parseEnv(source: NodeJS.ProcessEnv): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `${issue.path.join('.') || '(racine)'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Configuration d'environnement invalide — ${issues}`);
  }
  return result.data;
}
