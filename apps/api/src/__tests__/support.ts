import { randomBytes, randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { createDb, createPool, issueMfaEnrollmentToken } from '@fanours/db';
import { createLogger } from '@fanours/observability';
import { Redis } from 'ioredis';
import type { Pool } from 'pg';
import { inject } from 'vitest';
import { computeTotp } from '../common/totp.js';
import { createApp } from '../create-app.js';
import type { AppConfig } from '../common/config.js';
import type { Mailer, MailMessage } from '../common/mailer.js';
import { TEMPLATE_DATABASE } from './global-setup.js';

export const ORIGIN = 'https://shop.fanours.test';
export const WEBHOOK_SECRET = 'whsec_secret_de_test_0123456789';
export const CARRIER_SECRET = 'secret_transporteur_de_test_0123456789';
export const PASSWORD = 'un mot de passe solide';

export interface Harness {
  readonly app: NestExpressApplication;
  readonly url: string;
  /** Connexion propriétaire, pour préparer et inspecter les données. */
  readonly owner: Pool;
  readonly appPool: Pool;
  readonly redis: Redis;
  readonly mails: MailMessage[];
  readonly logs: string[];
  stop(): Promise<void>;
}

export const WEB_SERVER_KEY = randomBytes(32).toString('hex');

/** Base neuve copiée du modèle et base Redis propre au processus de test. */
export async function startHarness(
  overrides: Partial<AppConfig> = {},
  mailer?: Mailer,
): Promise<Harness> {
  const stack = inject('stack');
  const database = `test_${randomUUID().replaceAll('-', '')}`;
  const admin = createPool(stack.ownerUrl);
  await admin.query(`CREATE DATABASE ${database} TEMPLATE ${TEMPLATE_DATABASE}`);
  await admin.end();

  const ownerUrl = new URL(stack.ownerUrl);
  ownerUrl.pathname = `/${database}`;
  const owner = createPool(ownerUrl.href);
  const appUrl = new URL(ownerUrl);
  appUrl.username = 'app_test';
  appUrl.password = stack.appPassword;
  const appPool = createPool(appUrl.href);
  // Un processus n'exécute qu'un fichier à la fois : sa base Redis lui appartient.
  const redis = new Redis(`${stack.redisUrl}/${process.env['VITEST_POOL_ID'] ?? 0}`);
  await redis.flushdb();

  const mails: MailMessage[] = [];
  const logs: string[] = [];
  const app = await createApp({
    config: {
      appEnv: 'test',
      appBaseUrl: ORIGIN,
      corsOrigins: [ORIGIN],
      sessionSecret: randomBytes(32).toString('hex'),
      logHashKey: randomBytes(32).toString('hex'),
      mfaEncryptionKey: randomBytes(32),
      trustProxyHops: 1,
      paymentProvider: 'sandbox',
      paymentWebhookSecret: WEBHOOK_SECRET,
      shippingProvider: 'sandbox',
      shippingWebhookSecret: CARRIER_SECRET,
      webServerKey: WEB_SERVER_KEY,
      documentsDir: join(tmpdir(), `fanours-test-${database}`),
      ...overrides,
    },
    db: createDb(appPool),
    redis,
    mailer: mailer ?? {
      send: (message) => {
        mails.push(message);
        return Promise.resolve();
      },
    },
    logger: createLogger('api', 'test', 'k'.repeat(32), {
      write: (line: string) => void logs.push(line),
    }),
  });
  await app.listen(0, '127.0.0.1');

  return {
    app,
    url: await app.getUrl(),
    owner,
    appPool,
    redis,
    mails,
    logs,
    stop: async () => {
      await app.close();
      redis.disconnect();
      await appPool.end();
      await owner.end();
    },
  };
}

export interface Reply {
  readonly status: number;
  readonly headers: Headers;
  readonly body: ReplyBody;
}

/** Champs lus par les tests, toutes routes confondues. */
export interface ReplyBody {
  readonly data: {
    readonly status: string;
    readonly state: string;
    readonly csrfToken: string;
    readonly user: Record<string, unknown>;
    readonly sessions: readonly { readonly id: string; readonly current: boolean }[];
    readonly secret: string;
    readonly otpauthUrl: string;
    readonly recoveryCodes: readonly string[];
    readonly permissions: readonly string[];
  };
  readonly error: { readonly code: string; readonly correlationId: string };
}

let nextIp = 0;

/** Navigateur minimal : garde le cookie et le jeton CSRF, une IP par instance. */
export class Client {
  cookie = '';
  csrf = '';
  readonly ip = `10.0.${Math.floor(nextIp / 250)}.${(nextIp++ % 250) + 1}`;

  constructor(private readonly harness: Harness) {}

  async call(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string | undefined> = {},
  ): Promise<Reply> {
    const merged: Record<string, string | undefined> = {
      origin: ORIGIN,
      'x-forwarded-for': this.ip,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(this.cookie === '' ? {} : { cookie: this.cookie }),
      ...(this.csrf === '' ? {} : { 'x-csrf-token': this.csrf }),
      ...headers,
    };
    const response = await fetch(`${this.harness.url}${path}`, {
      method,
      headers: Object.entries(merged).filter((entry): entry is [string, string] => !!entry[1]),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const setCookie = response.headers.getSetCookie()[0];
    if (setCookie !== undefined) {
      const pair = setCookie.split(';')[0] ?? '';
      this.cookie = pair.endsWith('=') ? '' : pair;
    }
    const text = await response.text();
    const parsed = (text === '' ? {} : JSON.parse(text)) as ReplyBody;
    const csrf = (parsed as Partial<ReplyBody>).data?.csrfToken;
    if (csrf !== undefined) this.csrf = csrf;
    return { status: response.status, headers: response.headers, body: parsed };
  }

  get(path: string, headers?: Record<string, string | undefined>) {
    return this.call('GET', path, undefined, headers);
  }

  post(path: string, body?: unknown, headers?: Record<string, string | undefined>) {
    return this.call('POST', path, body, headers);
  }
}

/** Jeton et code envoyés par le dernier e-mail de ce type. */
export function lastMail(harness: Harness, kind: MailMessage['kind'], to: string) {
  const mail = harness.mails.findLast((m) => m.kind === kind && m.to === to);
  if (mail === undefined) throw new Error(`aucun e-mail ${kind}`);
  return {
    mail,
    token: /#token=([\w-]+)/.exec(mail.text)?.[1] ?? '',
    code: /\b(\d{6})\b/.exec(mail.text)?.[1] ?? '',
  };
}

export async function registerVerified(harness: Harness, email: string): Promise<Client> {
  const client = new Client(harness);
  await client.post('/v1/auth/signup', { email, password: PASSWORD });
  const { token } = lastMail(harness, 'email_verification', email);
  await client.post('/v1/auth/verify-email', { token, password: PASSWORD });
  return client;
}

export async function signIn(harness: Harness, email: string, password = PASSWORD) {
  const client = new Client(harness);
  const reply = await client.post('/v1/auth/signin', { email, password });
  return { client, reply };
}

export const code = (secret: string) => computeTotp(secret, Math.floor(Date.now() / 30_000));

/** Rend le code courant de nouveau utilisable, sans attendre 30 secondes. */
export const forgetCounter = (harness: Harness) =>
  harness.owner.query('UPDATE mfa_method SET last_counter = 0');

export async function userIdOf(harness: Harness, email: string): Promise<string> {
  const found = await harness.owner.query<{ id: string }>(
    'SELECT id FROM "user" WHERE email_normalized = $1',
    [email],
  );
  return found.rows[0]!.id;
}

export async function grant(harness: Harness, email: string, role: string): Promise<void> {
  await harness.owner.query(
    'INSERT INTO user_role (user_id, role_code, is_bootstrap) VALUES ($1, $2, true)',
    [await userIdOf(harness, email), role],
  );
}

export async function enroll(harness: Harness, email: string) {
  const client = await registerVerified(harness, email);
  await client.post('/v1/auth/signin', { email, password: PASSWORD });
  const started = await client.post('/v1/mfa/enroll', { password: PASSWORD });
  const secret = started.body.data.secret;
  const confirmed = await client.post('/v1/mfa/enroll/confirm', { code: code(secret) });
  if (confirmed.status !== 200) throw new Error(`enrôlement refusé : ${confirmed.status}`);
  await forgetCounter(harness);
  return { client, secret, recoveryCodes: confirmed.body.data.recoveryCodes };
}

/** Ce que fait l'exploitant avec `pnpm auth:mfa-token`, connexion propriétaire. */
export const enrollmentToken = (harness: Harness, email: string) =>
  issueMfaEnrollmentToken(createDb(harness.owner), email);

/** Justificatif fictif : sans pièce, aucun compte professionnel ne s'approuve. */
export async function uploadProof(h: Harness, client: Client): Promise<void> {
  const response = await fetch(
    `${h.url}/v1/business/documents?kind=company_registration&name=k.pdf`,
    {
      method: 'POST',
      headers: {
        origin: ORIGIN,
        cookie: client.cookie,
        'x-csrf-token': client.csrf,
        'x-forwarded-for': client.ip,
        'content-type': 'application/pdf',
      },
      body: new TextEncoder().encode('%PDF-1.4\njustificatif fictif\n%%EOF'),
    },
  );
  if (response.status !== 201) throw new Error(`upload ${response.status}`);
}
