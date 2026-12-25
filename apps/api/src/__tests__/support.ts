import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { createDb, createPool, issueMfaEnrollmentToken, migrate, seed } from '@fanours/db';
import { createLogger } from '@fanours/observability';
import { Redis } from 'ioredis';
import type { Pool } from 'pg';
import { GenericContainer } from 'testcontainers';
import { computeTotp } from '../common/totp.js';
import { createApp } from '../create-app.js';
import type { MailMessage } from '../common/mailer.js';

export const ORIGIN = 'https://shop.fanours.test';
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

export async function startHarness(): Promise<Harness> {
  const [postgres, redisContainer] = await Promise.all([
    new PostgreSqlContainer('postgres:16-alpine').withName(`fanours-test-${randomUUID()}`).start(),
    new GenericContainer('redis:7-alpine')
      .withName(`fanours-test-${randomUUID()}`)
      .withExposedPorts(6379)
      .start(),
  ]);
  const ownerUrl = postgres.getConnectionUri();
  const owner = createPool(ownerUrl);
  await migrate({
    directory: fileURLToPath(new URL('../../../../packages/db/migrations', import.meta.url)),
    client: owner,
  });
  await seed(ownerUrl);

  // L'application se connecte avec le rôle restreint, comme en production.
  const password = randomUUID();
  await owner.query(`CREATE ROLE app_test LOGIN PASSWORD '${password}' IN ROLE fanours_app`);
  const appUrl = new URL(ownerUrl);
  appUrl.username = 'app_test';
  appUrl.password = password;
  const appPool = createPool(appUrl.href);
  const redis = new Redis(
    `redis://${redisContainer.getHost()}:${redisContainer.getMappedPort(6379)}`,
  );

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
    },
    db: createDb(appPool),
    redis,
    mailer: {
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
      await Promise.all([postgres.stop(), redisContainer.stop()]);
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

/** Ce que fait l'exploitant avec le script `mfa:token`, connexion propriétaire. */
export const enrollmentToken = (harness: Harness, email: string) =>
  issueMfaEnrollmentToken(createDb(harness.owner), email);
