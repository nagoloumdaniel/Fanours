import { z } from 'zod';

export const ENV_NAMES = ['local', 'test', 'staging', 'production'] as const;

export type EnvName = (typeof ENV_NAMES)[number];

// z.url() seul accepte javascript:, mailto: et « localhost:3000 ».
function urlWith(protocol: RegExp) {
  return z.url({ protocol }).regex(/^[a-z]+:\/\//i, 'URL attendue avec ://');
}

const httpUrl = urlWith(/^https?$/);

// Origine exacte : schéma, hôte et port, sans joker, chemin ni identifiants.
function isExactOrigin(value: string): boolean {
  if (value.includes('*') || !URL.canParse(value)) return false;
  const url = new URL(value);
  return /^https?:$/.test(url.protocol) && url.origin === value;
}

const corsOrigins = z
  .string()
  .transform((value) =>
    value
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
  )
  .pipe(z.array(z.string().refine(isExactOrigin, 'origine http(s) exacte attendue')).min(1));

// Dérogation : seul « true » l'active.
const optIn = z
  .enum(['true', 'false', ''])
  .default('')
  .transform((value) => value === 'true');

// Pas de `.strict()` : process.env contient toujours des variables système (PATH…).
export const envSchema = z
  .object({
    APP_ENV: z.enum(ENV_NAMES),
    APP_BASE_URL: httpUrl,
    CORS_ORIGINS: corsOrigins,
    DATABASE_URL: urlWith(/^postgres(ql)?$/),
    // Migrations et seed seuls : absente de l'application en production.
    DATABASE_MIGRATION_URL: z.preprocess(
      (value) => (value === '' ? undefined : value),
      urlWith(/^postgres(ql)?$/).optional(),
    ),
    REDIS_URL: urlWith(/^rediss?$/),
    SESSION_SECRET: z.string().min(32),
    // 32 octets en base64 : chiffre les secrets TOTP.
    MFA_ENCRYPTION_KEY: z
      .string()
      .refine(
        (value) => Buffer.from(value, 'base64').length === 32,
        '32 octets en base64 attendus',
      ),
    // Nombre de proxys de confiance devant l'API (X-Forwarded-For).
    // Vide vaut absent : Number('') donnerait un 0 silencieux.
    TRUST_PROXY_HOPS: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.coerce.number().int().min(0).max(5).optional(),
    ),
    LOG_HASH_KEY: z.string().min(32),
    CONSENT_SECRET: z.string().min(32),
    KMS_KEY_ARN: z.string().min(1),
    EMAIL_PROVIDER: z.string().min(1),
    EMAIL_API_KEY: z.string().min(1),
    // Expéditeur sur le domaine vérifié chez le fournisseur ; exigé hors local et test.
    EMAIL_FROM: z.string().default(''),
    PAYMENT_PROVIDER: z.string().min(1),
    PAYMENT_API_KEY: z.string().min(1),
    PAYMENT_WEBHOOK_SECRET: z.string().min(16),
    // Preuve qu'un appel vient du site : l'API a aussi une adresse publique directe.
    API_PROXY_SECRET: z.string().min(32).or(z.literal('')).default(''),
    // Preuve du rendu serveur : sa limite d'appels n'est pas celle d'un visiteur.
    WEB_SERVER_KEY: z.string().min(32).or(z.literal('')).default(''),
    // Antivirus clamd (INSTREAM) ; hôte vide : aucun.
    CLAMAV_HOST: z
      .string()
      .regex(/^[A-Za-z0-9._:-]*$/, 'nom d’hôte ou adresse IP attendu')
      .default(''),
    CLAMAV_PORT: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.coerce.number().int().min(1).max(65535).default(3310),
    ),
    // Risque accepté explicitement : déposer des justificatifs sans antivirus.
    ALLOW_UNSCANNED_UPLOADS: optIn,
    // Risque accepté explicitement : clé Stripe de test en production.
    ALLOW_TEST_PAYMENT_KEY: optIn,
    SHIPPING_PROVIDER: z.string().min(1),
    SHIPPING_API_KEY: z.string().min(1),
    S3_ENDPOINT: httpUrl,
    S3_REGION: z.string().min(1),
    S3_BUCKET_PUBLIC: z.string().min(1),
    S3_BUCKET_PRIVATE: z.string().min(1),
    S3_ACCESS_KEY_ID: z.string().min(1),
    S3_SECRET_ACCESS_KEY: z.string().min(1),
    CDN_BASE_URL: httpUrl,
    SENTRY_DSN: z.string().default(''),
    OTEL_EXPORTER_OTLP_ENDPOINT: z.string().default(''),
    ANALYTICS_WRITE_KEY: z.string().min(1),
  })
  .superRefine((env, context) => {
    const owner = env.DATABASE_MIGRATION_URL;
    if (owner !== undefined && new URL(owner).username === new URL(env.DATABASE_URL).username) {
      context.addIssue({
        code: 'custom',
        path: ['DATABASE_MIGRATION_URL'],
        message: 'compte distinct de DATABASE_URL obligatoire',
      });
    }
    // Une clé de production débite de vraies cartes.
    if (env.APP_ENV !== 'production' && /^(sk|rk)_live_/.test(env.PAYMENT_API_KEY)) {
      context.addIssue({
        code: 'custom',
        path: ['PAYMENT_API_KEY'],
        message: `clé Stripe de production interdite en ${env.APP_ENV}`,
      });
    }
    // Une carte d'essai donnerait une commande « payée » sans argent.
    if (
      env.APP_ENV === 'production' &&
      /^(sk|rk)_test_/.test(env.PAYMENT_API_KEY) &&
      !env.ALLOW_TEST_PAYMENT_KEY
    ) {
      context.addIssue({
        code: 'custom',
        path: ['PAYMENT_API_KEY'],
        message: 'clé Stripe de test en production : ALLOW_TEST_PAYMENT_KEY=true exigé',
      });
    }
    if (env.APP_ENV !== 'staging' && env.APP_ENV !== 'production') return;
    // Incomplet, le paiement resterait « indisponible » sans que rien ne le dise.
    if (env.PAYMENT_PROVIDER === 'stripe') {
      if (!/^(sk|rk)_(test|live)_/.test(env.PAYMENT_API_KEY)) {
        context.addIssue({
          code: 'custom',
          path: ['PAYMENT_API_KEY'],
          message: 'clé secrète ou restreinte Stripe attendue',
        });
      }
      if (!env.PAYMENT_WEBHOOK_SECRET.startsWith('whsec_')) {
        context.addIssue({
          code: 'custom',
          path: ['PAYMENT_WEBHOOK_SECRET'],
          message: 'secret de signature Stripe attendu',
        });
      }
    }
    // Le bac à sable encaisse sans argent : jamais sur une plateforme réelle.
    if (['sandbox', 'stub', 'e2e'].includes(env.PAYMENT_PROVIDER)) {
      context.addIssue({
        code: 'custom',
        path: ['PAYMENT_PROVIDER'],
        message: `bac à sable interdit en ${env.APP_ENV}`,
      });
    }
    if (['sandbox', 'stub', 'e2e'].includes(env.SHIPPING_PROVIDER)) {
      context.addIssue({
        code: 'custom',
        path: ['SHIPPING_PROVIDER'],
        message: `bac à sable interdit en ${env.APP_ENV}`,
      });
    }
    // Un seul fournisseur branché : toute autre valeur laisserait les messages sur place.
    if (env.EMAIL_PROVIDER !== 'resend') {
      context.addIssue({
        code: 'custom',
        path: ['EMAIL_PROVIDER'],
        message: `« resend » obligatoire en ${env.APP_ENV}`,
      });
    }
    if (!/^([^<>@]+<[^<>@\s]+@[^<>@\s]+>|[^<>@\s]+@[^<>@\s]+)$/.test(env.EMAIL_FROM)) {
      context.addIssue({
        code: 'custom',
        path: ['EMAIL_FROM'],
        message: `adresse d’expédition obligatoire en ${env.APP_ENV}`,
      });
    }
    // Images publiques et documents privés ne partagent jamais un bucket.
    if (env.S3_BUCKET_PUBLIC === env.S3_BUCKET_PRIVATE) {
      context.addIssue({
        code: 'custom',
        path: ['S3_BUCKET_PRIVATE'],
        message: 'bucket distinct de S3_BUCKET_PUBLIC obligatoire',
      });
    }
    if (env.API_PROXY_SECRET === '') {
      context.addIssue({
        code: 'custom',
        path: ['API_PROXY_SECRET'],
        message: `obligatoire en ${env.APP_ENV}`,
      });
    }
    // Oublié derrière un proxy, tous les clients partageraient une seule IP.
    if (env.TRUST_PROXY_HOPS === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['TRUST_PROXY_HOPS'],
        message: `obligatoire en ${env.APP_ENV}`,
      });
    }
    for (const name of ['APP_BASE_URL', 'CDN_BASE_URL', 'S3_ENDPOINT'] as const) {
      if (!/^https:/i.test(env[name])) {
        context.addIssue({
          code: 'custom',
          path: [name],
          message: `https obligatoire en ${env.APP_ENV}`,
        });
      }
    }
  })
  .transform((env) => ({ ...env, TRUST_PROXY_HOPS: env.TRUST_PROXY_HOPS ?? 0 }));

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
