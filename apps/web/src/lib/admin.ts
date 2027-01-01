// Garde de l'espace d'équipe, côté serveur : session, second facteur et rôle lus à l'API
// à chaque rendu. L'API revérifie ensuite chaque appel.
import type { Locale } from '@fanours/i18n';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import type { Session } from './api';
import { pathFor } from './locale';
import { proxyHeaders } from './proxy';
import { visitorOf } from './visitor-limit';

const apiUrl = process.env['API_URL'] ?? 'http://127.0.0.1:4000';

export interface Staff {
  readonly userId: string;
  readonly email: string;
  readonly csrfToken: string;
  readonly roles: readonly string[];
  /** `ressource:action`. */
  readonly permissions: readonly string[];
}

/** `null` : compte sans rôle d'équipe. Sans session complète, la connexion est ouverte. */
export const staffSession = cache(async (locale: Locale): Promise<Staff | null> => {
  const incoming = await headers();
  const init: RequestInit = {
    headers: {
      cookie: (await cookies()).toString(),
      ...proxyHeaders(visitorOf(incoming.get('x-forwarded-for'))),
    },
    cache: 'no-store',
  };
  const read = async <T>(path: string): Promise<T | number> => {
    const response = await fetch(`${apiUrl}/v1/${path}`, init);
    if (response.status === 401 || response.status === 403) return response.status;
    if (!response.ok) throw new Error(`API : ${response.status}`);
    return ((await response.json()) as { data: T }).data;
  };

  const session = await read<Session>('auth/session');
  if (typeof session === 'number') redirect(pathFor(locale, 'login'));
  if (session.state === 'mfa_required') redirect(pathFor(locale, 'mfa'));
  if (session.state === 'mfa_enrollment_required') redirect(pathFor(locale, 'mfa/setup'));
  if (session.roles.length === 0) return null;
  const staff = await read<Pick<Staff, 'userId' | 'roles' | 'permissions'>>('admin/session');
  if (typeof staff === 'number') return null;
  return { ...staff, email: session.user.email, csrfToken: session.csrfToken };
});
