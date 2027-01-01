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
  /** Vide ou absent : l'API répond à tous (local et test). */
  readonly proxySecret?: string;
  readonly paymentProvider: string;
  /** Clé secrète du prestataire ; lue seulement si c'est Stripe. */
  readonly paymentApiKey?: string;
  /** Faux serveur Stripe des tests ; jamais lu dans l'environnement. */
  readonly stripeApiUrl?: string;
  readonly paymentWebhookSecret: string;
  readonly shippingProvider: string;
  /** Signe les messages de suivi du bac à sable ; dérivée, jamais saisie. */
  readonly shippingWebhookSecret: string;
  /** Clé du serveur web ; vide : aucune limite à part. */
  readonly webServerKey: string;
  /** Fournisseur d'e-mail ; absent en local et en test, où rien ne sort. */
  readonly email?: { readonly apiKey: string; readonly from: string };
  /** Stockage objet ; absent en local et en test, où le disque suffit. */
  readonly objectStorage?: ObjectStorageConfig;
  /** Absent : les dépôts ne sont pas analysés. */
  readonly antivirus?: AntivirusConfig;
  /** Sans antivirus, accepte quand même les justificatifs en staging et production. */
  readonly allowUnscannedUploads?: boolean;
  /** Fichiers sur disque : local et test seulement. */
  readonly documentsDir: string;
}

export interface AntivirusConfig {
  readonly host: string;
  readonly port: number;
  /** Délai total d'une analyse. */
  readonly timeoutMs?: number;
}

export interface ObjectStorageConfig {
  readonly endpoint: string;
  readonly region: string;
  readonly publicBucket: string;
  readonly privateBucket: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
}

export function isSecureCookie(config: AppConfig): boolean {
  return envMatrix({ APP_ENV: config.appEnv }).sessionCookieSecure;
}

/** Refuse de démarrer si la configuration est absente ou invalide. */
export function loadConfig(source: NodeJS.ProcessEnv) {
  const env = parseEnv(source);
  const real = env.APP_ENV === 'staging' || env.APP_ENV === 'production';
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
      proxySecret: env.API_PROXY_SECRET,
      paymentProvider: env.PAYMENT_PROVIDER,
      paymentApiKey: env.PAYMENT_API_KEY,
      paymentWebhookSecret: env.PAYMENT_WEBHOOK_SECRET,
      shippingProvider: env.SHIPPING_PROVIDER,
      shippingWebhookSecret: hmac(env.SESSION_SECRET, 'shipping-webhook'),
      webServerKey: env.WEB_SERVER_KEY,
      ...(env.CLAMAV_HOST ? { antivirus: { host: env.CLAMAV_HOST, port: env.CLAMAV_PORT } } : {}),
      allowUnscannedUploads: env.ALLOW_UNSCANNED_UPLOADS,
      documentsDir: source['DOCUMENTS_DIR'] || join(tmpdir(), 'fanours-documents'),
      ...(real
        ? {
            email: { apiKey: env.EMAIL_API_KEY, from: env.EMAIL_FROM },
            objectStorage: {
              endpoint: env.S3_ENDPOINT,
              region: env.S3_REGION,
              publicBucket: env.S3_BUCKET_PUBLIC,
              privateBucket: env.S3_BUCKET_PRIVATE,
              accessKeyId: env.S3_ACCESS_KEY_ID,
              secretAccessKey: env.S3_SECRET_ACCESS_KEY,
            },
          }
        : {}),
    } satisfies AppConfig,
  };
}
