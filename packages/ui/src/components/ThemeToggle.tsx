'use client';

import { Monitor, Moon, Sun } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { THEME_STORAGE_KEY, type ThemePreference } from '../theme-script.js';
import { IconButton } from './Button.js';
import { cx } from './primitives.js';

const darkQuery = () =>
  typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null;

function apply(preference: ThemePreference): void {
  const resolved = preference === 'auto' ? (darkQuery()?.matches ? 'dark' : 'light') : preference;
  const root = document.documentElement;
  root.setAttribute('data-theme', resolved);
  const color = getComputedStyle(root).getPropertyValue('--color-bg').trim();
  const meta = document.querySelector('meta[name="theme-color"]');
  if (color) meta?.setAttribute('content', color);
}

function stored(): ThemePreference {
  try {
    const value = localStorage.getItem(THEME_STORAGE_KEY);
    return value === 'light' || value === 'dark' ? value : 'auto';
  } catch {
    return 'auto';
  }
}

export function useThemePreference() {
  const [preference, setState] = useState<ThemePreference>('auto');

  useEffect(() => setState(stored()), []);

  useEffect(() => {
    if (preference !== 'auto') return undefined;
    const query = darkQuery();
    const follow = () => apply('auto');
    query?.addEventListener('change', follow);
    return () => query?.removeEventListener('change', follow);
  }, [preference]);

  const setPreference = useCallback((next: ThemePreference) => {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Le choix reste valable pour la page en cours.
    }
    apply(next);
    setState(next);
  }, []);

  return { preference, setPreference };
}

const ORDER = ['light', 'dark', 'auto'] as const;
const ICONS = { light: Sun, dark: Moon, auto: Monitor };

export interface ThemeToggleProps {
  /** Nom accessible selon le choix actif, ex. « Thème : sombre ». */
  readonly labels: Readonly<Record<ThemePreference, string>>;
}

export function ThemeToggle({ labels }: ThemeToggleProps) {
  const { preference, setPreference } = useThemePreference();
  const next = ORDER[(ORDER.indexOf(preference) + 1) % ORDER.length] ?? 'auto';
  return (
    <IconButton
      label={labels[preference]}
      onClick={() => setPreference(next)}
      icon={
        <span className="relative block size-5">
          {ORDER.map((theme) => {
            const Icon = ICONS[theme];
            return (
              <Icon
                key={theme}
                className={cx(
                  'absolute inset-0 size-5 transition-[opacity,transform] duration-(--duration-normal) ease-out',
                  theme === preference ? 'scale-100 rotate-0' : 'scale-50 -rotate-90 opacity-0',
                )}
              />
            );
          })}
        </span>
      }
    />
  );
}
