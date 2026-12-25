'use client';

import { useI18n } from '@fanours/i18n';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiFailure, type Session, type SessionState } from './api';
import { pathFor } from './locale';

const ROUTES: Readonly<Record<SessionState, string>> = {
  authenticated: 'account',
  mfa_required: 'mfa',
  mfa_enrollment_required: 'mfa/setup',
};

export const routeFor = (state: SessionState): string => ROUTES[state];

/** `stays` dit si la page convient à la session ; sinon l'étape attendue est ouverte. */
export function useSession(stays: (session: Session) => boolean) {
  const { locale } = useI18n();
  const router = useRouter();
  const [session, setSession] = useState<Session>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setFailed(false);
    api<Session>('auth/session').then(
      (found) => {
        if (!active) return;
        if (stays(found)) setSession(found);
        else router.replace(pathFor(locale, routeFor(found.state)));
      },
      (error: unknown) => {
        if (!active) return;
        const code = error instanceof ApiFailure ? error.code : 'network';
        if (code === 'unauthenticated' || code === 'session_expired') {
          const reason = code === 'session_expired' ? '?expired' : '';
          router.replace(`${pathFor(locale, 'login')}${reason}`);
        } else setFailed(true);
      },
    );
    return () => {
      active = false;
    };
    // `stays` est évalué une fois : la page change d'elle-même la session ensuite.
  }, [attempt, locale, router]);

  return { session, failed, retry: useCallback(() => setAttempt((n) => n + 1), []) };
}
