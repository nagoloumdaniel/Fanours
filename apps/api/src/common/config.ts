import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { envMatrix, parseEnv, type EnvName } from '@fanours/config';
import { hmac } from './crypto.js';

export interface AppConfig {
  readonly appEnv: EnvName;
  readonly appBaseUrl: string;
  readonly corsOrigins: readonly string[];
  readonly sessionSecret: string;
  readonly logHashKey: string;
  readonly mfaEncryptionKey: Buffer;
  readonly trustProxyHops: number;
  readonly paymentProvider: string;
  readonly paymentWebhookSecret: string;
  readonly shippingProvider: string;
  /** Signe les messages de suivi du bac à sable ; dérivée, jamais saisie. */
  readonly shippingWebhookSecret: string;
  /** Clé du serveur web ; vide : aucune limite à part. */
  readonly webServerKey: string;
  /** Documents PDF sur disque : local et test seulement, faute de stockage objet. */
  readonly documentsDir: string;
}

export function isSecureCookie(config: AppConfig): boolean {
  return envMatrix({ APP_ENV: config.appEnv }).sessionCookieSecure;
}

/** Refuse de démarrer si la configuration est absente ou invalide. */
export function loadConfig(source: NodeJS.ProcessEnv) {
  const env = parseEnv(source);
  return {
    databaseUrl: env.DATABASE_URL,
    redisUrl: env.REDIS_URL,
    app: {
      appEnv: env.APP_ENV,
      appBaseUrl: env.APP_BASE_URL,
      corsOrigins: env.CORS_ORIGINS,
      sessionSecret: env.SESSION_SECRET,
      logHashKey: env.LOG_HASH_KEY,
      mfaEncryptionKey: Buffer.from(env.MFA_ENCRYPTION_KEY, 'base64'),
      trustProxyHops: env.TRUST_PROXY_HOPS,
      paymentProvider: env.PAYMENT_PROVIDER,
      paymentWebhookSecret: env.PAYMENT_WEBHOOK_SECRET,
      shippingProvider: env.SHIPPING_PROVIDER,
      shippingWebhookSecret: hmac(env.SESSION_SECRET, 'shipping-webhook'),
      webServerKey: env.WEB_SERVER_KEY,
      documentsDir: source['DOCUMENTS_DIR'] || join(tmpdir(), 'fanours-documents'),
    } satisfies AppConfig,
  };
}
