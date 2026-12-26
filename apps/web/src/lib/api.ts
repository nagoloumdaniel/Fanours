import type { ApiEnvelope, ApiErrorBody, ApiErrorCode } from '@fanours/contracts';

export type FailureCode = ApiErrorCode | 'network';

export class ApiFailure extends Error {
  constructor(
    readonly code: FailureCode,
    readonly details?: Readonly<Record<string, unknown>>,
  ) {
    super(code);
  }
}

export type SessionState = 'authenticated' | 'mfa_required' | 'mfa_enrollment_required';

export interface Session {
  readonly state: SessionState;
  readonly csrfToken: string;
  readonly roles: readonly string[];
  readonly user: {
    readonly email: string;
    readonly displayName: string | null;
    readonly mfaEnabled: boolean;
  };
}

export const STEP_UP_EVENT = 'fanours:step-up';

/** Appel à l'API, sur la même origine. Aucune réponse n'est mise en cache. */
export async function api<T>(
  path: string,
  {
    body,
    file,
    csrf,
    method,
  }: {
    body?: unknown;
    /** Envoyé tel quel, avec son propre type. */
    file?: File;
    csrf?: string;
    method?: 'PATCH' | 'PUT' | 'DELETE';
  } = {},
): Promise<T> {
  let response: Response;
  let payload: unknown;
  try {
    response = await fetch(`/api/v1/${path}`, {
      method: method ?? (body === undefined && file === undefined ? 'GET' : 'POST'),
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(file === undefined ? {} : { 'content-type': file.type }),
        ...(csrf === undefined ? {} : { 'x-csrf-token': csrf }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(file === undefined ? {} : { body: file }),
      cache: 'no-store',
      credentials: 'same-origin',
    });
    payload = response.status === 204 ? { data: undefined } : await response.json();
  } catch {
    throw new ApiFailure('network');
  }
  if (!response.ok) {
    const failure = (payload as Partial<ApiErrorBody>).error;
    // L'espace d'équipe propose alors de ressaisir le second facteur.
    if (failure?.code === 'mfa_required') window.dispatchEvent(new Event(STEP_UP_EVENT));
    throw new ApiFailure(failure?.code ?? 'network', failure?.details);
  }
  return (payload as ApiEnvelope<T>).data;
}
