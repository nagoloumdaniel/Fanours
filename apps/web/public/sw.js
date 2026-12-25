/* Service worker Fanours. Changer VERSION purge les anciens caches.
   Tout est refusé au cache par défaut : seules les pages publiques listées et les
   fichiers statiques y entrent. Panier, commandes, compte, paiement, factures et
   API passent toujours par le réseau. */
const VERSION = 'fanours-sw-v1';
const PAGES = `${VERSION}-pages`;
// shortcut: le cache statique n'est vidé qu'au changement de VERSION.
const STATIC = `${VERSION}-static`;
const OFFLINE = '/offline.html';

// Accueil, catalogue et fiches produit : rendus côté serveur sans aucune session.
const PUBLIC_PAGE = /^\/(fr|en|zh-cn)(\/catalogue|\/produits\/[^/]+)?$/;

function classify(url, method, mode) {
  const { origin, pathname, search } = new URL(url);
  if (method !== 'GET' || origin !== self.location.origin) return 'network';
  if (pathname.startsWith('/_next/static/') || pathname.startsWith('/icons/')) return 'static';
  // Les données de navigation de Next (hors « navigate ») ne sont jamais gardées.
  if (mode !== 'navigate') return 'network';
  return !search && PUBLIC_PAGE.test(pathname) ? 'page' : 'navigation';
}

const storable = (response) => response.status === 200 && !response.redirected;

async function keep(name, request, response) {
  if (storable(response)) await (await caches.open(name)).put(request, response.clone());
  return response;
}

async function networkFirst(request, cacheable) {
  try {
    const response = await fetch(request);
    return cacheable ? await keep(PAGES, request, response) : response;
  } catch {
    return (cacheable && (await caches.match(request))) || (await caches.match(OFFLINE));
  }
}

async function purge() {
  const names = await caches.keys();
  const old = names.filter((name) => name.startsWith('fanours-') && !name.startsWith(VERSION));
  await Promise.all(old.map((name) => caches.delete(name)));
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC)
      .then((cache) => cache.add(OFFLINE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(purge().then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const kind = classify(request.url, request.method, request.mode);
  if (kind === 'network') return;
  if (kind === 'static') {
    event.respondWith(
      caches
        .match(request)
        .then((cached) => cached || fetch(request).then((r) => keep(STATIC, request, r))),
    );
    return;
  }
  event.respondWith(networkFirst(request, kind === 'page'));
});
