// Analyse par clamd (commande INSTREAM) avant tout stockage. Sans verdict net, rien ne passe.
import { createHash } from 'node:crypto';
import { connect } from 'node:net';
import { writeAudit } from './audit.js';
import type { AntivirusConfig } from './config.js';
import type { AppDeps } from './deps.js';
import { ApiError } from './errors.js';

export type Verdict =
  | { readonly infected: false }
  | { readonly infected: true; readonly signature: string };

const CHUNK = 64 * 1024;
const TIMEOUT_MS = 30_000;

/** Seul le nom est journalisé. */
function failure(reason: 'network' | 'timeout' | 'reply'): Error {
  const error = new Error(`analyse antivirus impossible : ${reason}`);
  error.name = `ScanFailed_${reason}`;
  return error;
}

const sized = (length: number) => {
  const header = Buffer.alloc(4);
  header.writeUInt32BE(length);
  return header;
};

export function clamdScanner({ host, port, timeoutMs = TIMEOUT_MS }: AntivirusConfig) {
  return (content: Buffer): Promise<Verdict> =>
    new Promise((resolve, reject) => {
      const socket = connect({ host, port });
      let reply = '';
      // Délai global : un clamd qui répond au compte-gouttes ne le repousse pas.
      const deadline = setTimeout(() => done(failure('timeout')), timeoutMs);
      const done = (error: Error | null) => {
        clearTimeout(deadline);
        socket.destroy();
        if (error) return reject(error);
        // Réponse en « z » : terminée par un octet nul.
        const found = /^stream: (.+) FOUND\0/.exec(reply);
        if (found) return resolve({ infected: true, signature: found[1]! });
        if (reply.startsWith('stream: OK\0')) return resolve({ infected: false });
        reject(failure('reply'));
      };
      socket.on('error', () => done(failure('network')));
      socket.on('close', () => done(null));
      socket.on('data', (data) => {
        reply += data.toString('utf8');
        if (reply.includes('\0') || reply.length > 4096) done(null);
      });
      socket.write('zINSTREAM\0');
      for (let at = 0; at < content.length; at += CHUNK) {
        const chunk = content.subarray(at, at + CHUNK);
        socket.write(sized(chunk.length));
        socket.write(chunk);
      }
      socket.write(sized(0));
    });
}

export interface Upload {
  readonly content: Buffer;
  /** Nature du dépôt, reprise dans le journal. */
  readonly target: 'business_document' | 'order_document' | 'media' | 'catalog_import';
  readonly actorId: string;
  readonly correlationId: string;
}

/**
 * À appeler avant tout stockage. « not_scanned » veut dire qu'aucun antivirus n'est
 * configuré ; configuré mais sans verdict, le dépôt est refusé.
 */
export async function screenUpload(
  { config, db, logger }: Pick<AppDeps, 'config' | 'db' | 'logger'>,
  { content, target, actorId, correlationId }: Upload,
): Promise<'clean' | 'not_scanned'> {
  if (!config.antivirus) return 'not_scanned';
  const verdict = await clamdScanner(config.antivirus)(content).catch((error: Error) => {
    logger.error({ event: 'scan.failed', target, error: error.name }, 'antivirus');
    throw new ApiError('upstream_unavailable');
  });
  if (!verdict.infected) return 'clean';
  await writeAudit(db, {
    action: 'upload.infected',
    objectType: target,
    // L'empreinte identifie le fichier sans rien en conserver.
    objectId: createHash('sha256').update(content).digest('hex'),
    actorId,
    correlationId,
    result: 'denied',
    // « signature » est un nom masqué par le journal.
    metadata: { threat: verdict.signature, sizeBytes: content.length },
  });
  throw new ApiError('file_infected');
}
