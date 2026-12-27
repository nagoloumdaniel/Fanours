// Contrôle et chiffrement des justificatifs. Le type vient du contenu, jamais du nom.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import type { AppConfig } from '../../common/config.js';
import { ApiError } from '../../common/errors.js';

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const MAX_DOCUMENTS = 5;
export const UPLOAD_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] as const;
export type UploadType = (typeof UPLOAD_TYPES)[number];

const starts = (content: Buffer, bytes: readonly number[], at = 0) =>
  bytes.every((byte, i) => content[at + i] === byte);
const ascii = (value: string) => [...Buffer.from(value, 'ascii')];

export function detectType(content: Buffer): UploadType | null {
  if (starts(content, ascii('%PDF-'))) return 'application/pdf';
  if (starts(content, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (starts(content, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (starts(content, ascii('RIFF')) && starts(content, ascii('WEBP'), 8)) return 'image/webp';
  return null;
}

export type ScanResult = 'clean' | 'infected' | 'not_scanned';

/**
 * shortcut: aucun antivirus disponible, rien n'est analysé. Brancher le moteur ici
 * (ClamAV ou service) avant d'ouvrir le dépôt au public.
 */
export const scanDocument: (content: Buffer) => Promise<ScanResult> = () =>
  Promise.resolve('not_scanned');

/** Un fichier infecté est refusé ; non analysé, il ne passe en ligne que sur décision écrite. */
export function assertStorable(
  config: Pick<AppConfig, 'appEnv' | 'allowUnscannedUploads'>,
  scan: ScanResult,
): void {
  if (scan === 'infected') throw new ApiError('validation_failed');
  const real = config.appEnv === 'staging' || config.appEnv === 'production';
  if (scan === 'not_scanned' && real && !config.allowUnscannedUploads) {
    throw new ApiError('upstream_unavailable');
  }
}

/**
 * shortcut: clé dérivée de la clé MFA ; passer à une clé de données KMS avec le
 * stockage objet, avant la production.
 */
const keyFrom = (master: Buffer) =>
  Buffer.from(hkdfSync('sha256', master, '', 'fanours:business-documents:v1', 32));

/** AES-256-GCM : IV, étiquette, données. L'identifiant du document est authentifié. */
export function encryptFile(master: Buffer, content: Buffer, id: string): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFrom(master), iv).setAAD(Buffer.from(id));
  const data = Buffer.concat([cipher.update(content), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]);
}

export function decryptFile(master: Buffer, stored: Buffer, id: string): Buffer {
  const decipher = createDecipheriv('aes-256-gcm', keyFrom(master), stored.subarray(0, 12), {
    authTagLength: 16,
  })
    .setAAD(Buffer.from(id))
    .setAuthTag(stored.subarray(12, 28));
  return Buffer.concat([decipher.update(stored.subarray(28)), decipher.final()]);
}
