// Redirections saisies par l'équipe, gardées 10 secondes par processus.
import { isPublicSitePath, SITE_PATH } from '@fanours/domain';
import { proxyHeaders } from './proxy';

const TTL_MS = 10_000;
let rules = new Map<string, string>();
let readAt = 0;

/** Une API muette ne bloque jamais une page : les règles précédentes restent. */
export async function redirectFor(pathname: string, now = Date.now()): Promise<string | null> {
  if (!isPublicSitePath(pathname)) return null;
  if (now - readAt > TTL_MS) {
    readAt = now;
    try {
      const response = await fetch(
        `${process.env['API_URL'] ?? 'http://127.0.0.1:4000'}/v1/content/redirects`,
        { headers: proxyHeaders(), cache: 'no-store', signal: AbortSignal.timeout(1000) },
      );
      if (response.ok) {
        const { data } = (await response.json()) as {
          data: { redirects: { from: string; to: string }[] };
        };
        rules = new Map(data.redirects.map(({ from, to }) => [from, to]));
      }
    } catch {
      // Déjà dit plus haut : on garde ce qu'on sait.
    }
  }
  const target = rules.get(pathname);
  // Revérifié ici : la destination reste un chemin du site, quoi que dise la source.
  return target && SITE_PATH.test(target) ? target : null;
}
