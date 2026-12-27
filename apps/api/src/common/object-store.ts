// Fichiers : disque en local et en test, stockage compatible S3 (Cloudflare R2) ailleurs.
// Deux espaces séparés. Le privé ne sort que par l'API, après autorisation.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { AwsClient } from 'aws4fetch';
import type { AppConfig, ObjectStorageConfig } from './config.js';
import type { AppDeps } from './deps.js';
import { ApiError } from './errors.js';

export type Visibility = 'private' | 'public';

export interface ObjectStore {
  put(key: string, content: Buffer, contentType?: string): Promise<void>;
  /** Un seul essai, plus court : pour un envoi fait sous verrou en base. */
  putOnce(key: string, content: Buffer): Promise<void>;
  /** `null` : le fichier n'existe pas. Une panne lève une erreur. */
  get(key: string): Promise<Buffer | null>;
  remove(key: string): Promise<void>;
}

const ATTEMPTS = 3;
const TIMEOUT_MS = 10_000;
const ONCE = { attempts: 1, timeoutMs: 8_000 };

export function s3Store(
  settings: ObjectStorageConfig,
  visibility: Visibility,
  onFailure: (method: string, reason: string) => void,
  retryDelayMs = 200,
): ObjectStore {
  const client = new AwsClient({
    accessKeyId: settings.accessKeyId,
    secretAccessKey: settings.secretAccessKey,
    service: 's3',
    region: settings.region,
  });
  const bucket = visibility === 'public' ? settings.publicBucket : settings.privateBucket;
  const root = `${settings.endpoint.replace(/\/+$/, '')}/${encodeURIComponent(bucket)}`;

  /** Rejouable : lire, écrire et effacer une même clé donnent le même résultat. */
  async function call(
    method: 'GET' | 'PUT' | 'DELETE',
    key: string,
    content?: Buffer,
    contentType?: string,
    { attempts, timeoutMs } = { attempts: ATTEMPTS, timeoutMs: TIMEOUT_MS },
  ): Promise<Buffer | null> {
    const url = `${root}/${key.split('/').map(encodeURIComponent).join('/')}`;
    for (let attempt = 1; ; attempt += 1) {
      let reason: string;
      let retry = true;
      try {
        const signed = await client.sign(url, {
          method,
          headers: contentType ? { 'content-type': contentType } : {},
          ...(content ? { body: new Uint8Array(content) } : {}),
          redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs),
        });
        const response = await fetch(signed);
        if (response.ok) return Buffer.from(await response.arrayBuffer());
        await response.body?.cancel();
        if (response.status === 404 && method !== 'PUT') return null;
        reason = String(response.status);
        retry = response.status === 429 || response.status >= 500;
      } catch {
        reason = 'network';
      }
      if (!retry || attempt >= attempts) {
        // Ni URL ni clé d'accès : la méthode et le statut suffisent au diagnostic.
        onFailure(method, reason);
        throw new ApiError('upstream_unavailable');
      }
      await sleep(retryDelayMs * 2 ** (attempt - 1));
    }
  }

  return {
    put: async (key, content, contentType) => {
      await call('PUT', key, content, contentType);
    },
    putOnce: async (key, content) => {
      await call('PUT', key, content, undefined, ONCE);
    },
    get: (key) => call('GET', key),
    remove: async (key) => {
      await call('DELETE', key);
    },
  };
}

function diskStore(folder: string): ObjectStore {
  const path = (key: string) => join(folder, key);
  const put = async (key: string, content: Buffer) => {
    await mkdir(dirname(path(key)), { recursive: true });
    await writeFile(path(key), content);
  };
  return {
    put,
    putOnce: put,
    get: (key) =>
      readFile(path(key)).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null;
        throw error;
      }),
    remove: (key) => rm(path(key), { force: true }),
  };
}

const local = (config: AppConfig) => config.appEnv === 'local' || config.appEnv === 'test';

/** `null` sans stockage objet hors local et test : rien ne s'écrit sur un serveur réel. */
export function storeFor(
  { config, logger }: Pick<AppDeps, 'config' | 'logger'>,
  visibility: Visibility = 'private',
): ObjectStore | null {
  if (config.objectStorage) {
    return s3Store(config.objectStorage, visibility, (method, reason) =>
      logger.error({ event: 'storage.failed', visibility, method, reason }, 'stockage objet'),
    );
  }
  if (!local(config)) return null;
  const folder = config.documentsDir;
  return diskStore(visibility === 'public' ? join(folder, 'public-media') : folder);
}
