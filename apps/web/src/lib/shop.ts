'use client';

import { formatDate, formatMoney, useI18n } from '@fanours/i18n';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiFailure, type FailureCode, type Session } from './api';

/** Lecture côté navigateur. La dernière réponse reste affichée pendant une relecture. */
export function useResource<T>(path: string | null) {
  const [data, setData] = useState<T>();
  const [code, setCode] = useState<FailureCode>();
  const [loading, setLoading] = useState(path !== null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (path === null) return;
    let active = true;
    setLoading(true);
    setCode(undefined);
    api<T>(path)
      .then(
        (found) => active && setData(found),
        (error: unknown) => active && setCode(error instanceof ApiFailure ? error.code : 'network'),
      )
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [path, attempt]);

  return {
    data,
    code,
    loading,
    set: setData,
    reload: useCallback(() => setAttempt((n) => n + 1), []),
  };
}

/** `null` : visiteur. `undefined` : pas encore connu. */
export function useViewer() {
  const [viewer, setViewer] = useState<Session | null>();
  useEffect(() => {
    let active = true;
    api<Session>('auth/session').then(
      (found) => active && setViewer(found.state === 'authenticated' ? found : null),
      () => active && setViewer(null),
    );
    return () => {
      active = false;
    };
  }, []);
  return viewer;
}

/** Devises d'affichage. Le débit reste dans la devise de référence. */
export const DISPLAY_CURRENCIES = ['EUR', 'XAF', 'XOF', 'USD', 'JPY', 'CNY'] as const;
const DISPLAY_KEY = 'fanours.display';

export function useDisplayCurrency() {
  const [currency, setCurrency] = useState('EUR');
  useEffect(() => {
    const stored = window.localStorage.getItem(DISPLAY_KEY);
    if (stored && (DISPLAY_CURRENCIES as readonly string[]).includes(stored)) setCurrency(stored);
  }, []);
  const choose = useCallback((next: string) => {
    window.localStorage.setItem(DISPLAY_KEY, next);
    setCurrency(next);
  }, []);
  return [currency, choose] as const;
}

export function useFormats() {
  const { locale } = useI18n();
  return useMemo(
    () => ({
      money: (amountMinor: number, currency: string) => formatMoney(amountMinor, currency, locale),
      date: (value: string) =>
        formatDate(new Date(value), locale, { dateStyle: 'medium', timeStyle: 'short' }),
    }),
    [locale],
  );
}

export const query = (values: Readonly<Record<string, string | undefined>>): string =>
  new URLSearchParams(
    Object.entries(values).filter((entry): entry is [string, string] => Boolean(entry[1])),
  ).toString();
