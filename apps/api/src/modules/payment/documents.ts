// Liens signés vers les documents privés : l'API vérifie puis transmet elle-même.
import { hmac, safeEqual } from '../../common/crypto.js';

export const LINK_TTL_SECONDS = 5 * 60;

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
