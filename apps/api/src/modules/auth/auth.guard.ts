import {
  Inject,
  Injectable,
  SetMetadata,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { hmac, safeEqual } from '../../common/crypto.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import { sessionCookieName } from './cookie.js';
import { resolveSession } from './sessions.js';

/**
 * `signed` : appel serveur à serveur, authentifié par la signature de son corps
 * (webhook) ou de son adresse (document) : ni session ni Origin.
 * `optional` : session lue si elle existe (panier), invité sinon.
 * `public` : sans session. `pending` : session ouverte, second facteur ou non.
 * `enrollment` : session complète ou en attente d'enrôlement MFA.
 * Sans annotation : session complète.
 */
export type AccessLevel = 'signed' | 'public' | 'optional' | 'pending' | 'enrollment' | 'full';

const ACCESS = 'fanours:access';
export const Access = (level: AccessLevel) => SetMetadata(ACCESS, level);

export function csrfToken(sessionSecret: string, tokenHash: string): string {
  return hmac(sessionSecret, `csrf:${tokenHash}`);
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(Reflector) private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const { config, db } = this.deps;
    const level =
      this.reflector.getAllAndOverride<AccessLevel | undefined>(ACCESS, [
        context.getHandler(),
        context.getClass(),
      ]) ?? 'full';
    if (level === 'signed') return true;
    const mutation = !SAFE_METHODS.has(request.method);
    if (mutation && !config.corsOrigins.includes(request.get('origin') ?? '')) {
      throw new ApiError('forbidden');
    }

    if (level === 'public') return true;

    const cookies = request.cookies as Partial<Record<string, string>>;
    const token = cookies[sessionCookieName(config)];
    if (!token) {
      if (level === 'optional') return true;
      throw new ApiError('unauthenticated');
    }
    let auth;
    try {
      auth = await resolveSession(db, token);
    } catch (error) {
      // Session périmée : le visiteur garde son panier d'invité.
      if (level === 'optional' && error instanceof ApiError) return true;
      throw error;
    }
    // Second facteur en attente : pas encore le compte, donc invité.
    if (level === 'optional' && auth.state !== 'authenticated') return true;

    const expected = csrfToken(config.sessionSecret, auth.tokenHash);
    if (mutation && !safeEqual(request.get('x-csrf-token') ?? '', expected)) {
      throw new ApiError('forbidden');
    }
    const allowed =
      level === 'pending' ||
      auth.state === 'authenticated' ||
      (level === 'enrollment' && auth.state === 'mfa_enrollment_required');
    if (!allowed) throw new ApiError('mfa_required');
    request.auth = auth;
    return true;
  }
}
