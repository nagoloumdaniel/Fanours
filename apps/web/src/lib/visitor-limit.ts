// Le rendu serveur partage un seul quota d'API : un visiteur ne doit pas l'épuiser.
export const PAGE_LIMIT = 300;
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
export function pageRetryAfter(visitor: string, now = Date.now()): number {
  let window = windows.get(visitor);
  if (!window || window.until <= now) {
    // La plus ancienne entrée sort : la mémoire reste bornée.
    if (windows.size >= MAX_TRACKED) windows.delete(windows.keys().next().value!);
    window = { count: 0, until: now + WINDOW_MS };
    windows.delete(visitor);
    windows.set(visitor, window);
  }
  window.count += 1;
  return window.count > PAGE_LIMIT ? Math.ceil((window.until - now) / 1000) : 0;
}
