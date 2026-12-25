import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export const KEY_VERSION = 'v1';

/**
 * AES-256-GCM. `context` (identifiant du compte) est authentifié : un secret
 * recopié sur un autre compte ne se déchiffre pas.
 *
 * shortcut: clé unique issue de l'environnement ; passer à une clé de données
 * KMS (KMS_KEY_ARN) avant la production, sous une nouvelle KEY_VERSION.
 */
export function encryptSecret(key: Buffer, plaintext: string, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(context));
  const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((part) => part.toString('base64url')).join('.');
}

export function decryptSecret(key: Buffer, envelope: string, context: string): string {
  const [iv, tag, data] = envelope.split('.').map((part) => Buffer.from(part, 'base64url'));
  if (!iv || !tag || !data) throw new Error('enveloppe invalide');
  const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 })
    .setAAD(Buffer.from(context))
    .setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}
