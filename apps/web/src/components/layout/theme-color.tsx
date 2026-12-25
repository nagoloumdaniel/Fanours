'use client';

import { useEffect } from 'react';

/** La barre du navigateur suit le fond du thème actif. */
export function ThemeColor() {
  useEffect(() => {
    const root = document.documentElement;
    const sync = () => {
      const color = getComputedStyle(root).getPropertyValue('--color-bg').trim();
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);
  return null;
}
