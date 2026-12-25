// Stockage des PDF et liens signés. shortcut: disque local ; un stockage objet privé
// (S3) doit le remplacer avant toute mise en ligne.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { AppConfig } from '../../common/config.js';
import { hmac, safeEqual } from '../../common/crypto.js';

export const LINK_TTL_SECONDS = 5 * 60;

export interface DocumentStore {
  put(key: string, content: Buffer): Promise<void>;
  /** `null` si le fichier a disparu : il se régénère depuis la facture. */
  get(key: string): Promise<Buffer | null>;
  remove(key: string): Promise<void>;
}

/** `null` hors local et test : rien ne s'écrit sur le disque d'un serveur réel. */
export function storeFor(config: AppConfig): DocumentStore | null {
  if (config.appEnv !== 'local' && config.appEnv !== 'test') return null;
  const path = (key: string) => join(config.documentsDir, key);
  return {
    put: async (key, content) => {
      await mkdir(dirname(path(key)), { recursive: true });
      await writeFile(path(key), content);
    },
    get: (key) =>
      readFile(path(key)).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null;
        throw error;
      }),
    remove: (key) => rm(path(key), { force: true }),
  };
}

const signature = (secret: string, id: string, expires: number) =>
  hmac(secret, `document:${id}:${expires}`);

export function signedQuery(secret: string, id: string, now = Date.now()): string {
  const expires = Math.floor(now / 1000) + LINK_TTL_SECONDS;
  return `expires=${expires}&signature=${signature(secret, id, expires)}`;
}

export function validLink(
  secret: string,
  id: string,
  expires: number,
  given: string,
  now = Date.now(),
): boolean {
  return expires * 1000 > now && safeEqual(given, signature(secret, id, expires));
}
