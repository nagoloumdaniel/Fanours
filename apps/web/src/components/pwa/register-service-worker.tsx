'use client';

import { useEffect } from 'react';

/** En production seulement : en développement, un cache masquerait les changements. */
export function RegisterServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;
    // Sans service worker, le site reste entièrement utilisable.
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  }, []);
  return null;
}
