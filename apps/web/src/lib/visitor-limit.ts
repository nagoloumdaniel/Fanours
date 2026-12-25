// Le rendu serveur partage un seul quota d'API : un visiteur ne doit pas l'épuiser.
export const PAGE_LIMIT = 300;
// Préchargements et navigations internes : environ 15 par page affichée.
export const FETCH_LIMIT = 1500;
const WINDOW_MS = 60_000;
const MAX_TRACKED = 10_000;

// shortcut: compteur en mémoire, par instance ; passer à un stockage partagé ou au
// pare-feu dès la deuxième instance web.
const windows = new Map<string, { count: number; until: number }>();

/**
 * Seule l'entrée ajoutée par le proxy de confiance compte : le début de la liste
 * vient du visiteur. Sans proxy frontal, l'adresse reste falsifiable.
 */
export function visitorOf(forwardedFor: string | null): string {
  const hops = Math.max(1, Number(process.env['TRUST_PROXY_HOPS']) || 1);
  const list = (forwardedFor ?? '').split(',').map((part) => part.trim());
  return list[Math.max(0, list.length - hops)] || 'unknown';
}

/** Renvoie 0 si la page est servie, sinon le délai en secondes. */
export function pageRetryAfter(visitor: string, fetched = false, now = Date.now()): number {
  const key = fetched ? `fetch ${visitor}` : visitor;
  const limit = fetched ? FETCH_LIMIT : PAGE_LIMIT;
  let window = windows.get(key);
  if (!window || window.until <= now) {
    // La plus ancienne entrée sort : la mémoire reste bornée.
    if (windows.size >= MAX_TRACKED) windows.delete(windows.keys().next().value!);
    window = { count: 0, until: now + WINDOW_MS };
    windows.delete(key);
    windows.set(key, window);
  }
  window.count += 1;
  return window.count > limit ? Math.ceil((window.until - now) / 1000) : 0;
}
