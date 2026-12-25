'use client';

import { useI18n, type MessageKey } from '@fanours/i18n';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiFailure, type FailureCode } from './api';

export type FailureMessages = Partial<Record<FailureCode, MessageKey>>;

/** Envoi d'un formulaire : un seul à la fois, erreur traduite, jamais de détail technique. */
export function useSubmit(messages: FailureMessages = {}) {
  const { t } = useI18n();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<FailureCode | null>(null);
  const busy = useRef(false);

  async function run(action: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setFailure(null);
    try {
      await action();
    } catch (error) {
      setFailure(error instanceof ApiFailure ? error.code : 'internal_error');
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  const key =
    failure === null
      ? null
      : (messages[failure] ??
        (failure === 'network' ? 'auth.error.network' : (`error.${failure}` as const)));
  return {
    pending,
    failure,
    error: key === null ? undefined : t(key),
    reset: () => setFailure(null),
    submit: (action: () => Promise<void>) => (event?: FormEvent) => {
      event?.preventDefault();
      void run(action);
    },
  };
}

/** Règles de saisie, identiques à celles de l'API, qui reste seule juge. */
export function useRules() {
  const { t } = useI18n();
  return {
    required: (value: string) => (value === '' ? t('auth.field.required') : undefined),
    email: (value: string) =>
      /^\s*[^\s@]+@[^\s@]+\.[^\s@]+\s*$/.test(value) ? undefined : t('auth.field.email'),
    password: (value: string) => (value.length >= 12 ? undefined : t('auth.field.passwordLength')),
    same: (value: string, other: string) =>
      value === other ? undefined : t('auth.field.mismatch'),
    code: (value: string) => (value.length === 6 ? undefined : t('auth.field.code')),
  };
}

export const isValid = (errors: Readonly<Record<string, string | undefined>>): boolean =>
  Object.values(errors).every((error) => error === undefined);

/**
 * Jeton d'un lien reçu par e-mail : `undefined` tant que non lu, `null` si absent.
 * Il quitte aussitôt la barre d'adresse et l'historique.
 */
export function useHashToken() {
  const [token, setToken] = useState<string | null>();
  useEffect(() => {
    // Un autre lien ouvert dans le même onglet ne change que le fragment : repartir de zéro.
    const reload = () => {
      if (window.location.hash.startsWith('#token=')) window.location.reload();
    };
    window.addEventListener('hashchange', reload);
    return () => window.removeEventListener('hashchange', reload);
  }, []);
  useEffect(() => {
    const found = new URLSearchParams(window.location.hash.slice(1)).get('token');
    if (found === null) {
      setToken((current) => current ?? null);
      return;
    }
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    setToken(found);
  }, []);
  return [token, setToken] as const;
}
