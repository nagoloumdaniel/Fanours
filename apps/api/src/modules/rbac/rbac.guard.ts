import {
  Inject,
  Injectable,
  SetMetadata,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants.js';
import { Reflector } from '@nestjs/core';
import type { Action, Resource } from '@fanours/domain';
import type { Request } from 'express';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { clientOf } from '../../common/http.js';
import { RATE_LIMITS, rateLimit } from '../../common/rate-limit.js';
import { authOf } from '../auth/auth.controller.js';
import { RbacService } from './rbac.service.js';

const REQUIRED = 'fanours:permission';

export const RequirePermission = (resource: Resource, action: Action) =>
  SetMetadata(REQUIRED, { resource, action });
/** Tout compte doté d'un rôle, second facteur vérifié. */
export const RequireStaff = () => SetMetadata(REQUIRED, 'staff');

const pathsOf = (target: object): string[] =>
  [(Reflect.getMetadata(PATH_METADATA, target) ?? '') as string | string[]].flat();

/** Chemin complet : le préfixe admin peut venir de la classe ou de la méthode. */
function isAdminRoute(context: ExecutionContext): boolean {
  const methodPaths = pathsOf(context.getHandler());
  return pathsOf(context.getClass()).some((prefix) =>
    methodPaths.some((path) =>
      /^\/v1\/admin(\/|$)/i.test(`/${prefix}/${path}`.replace(/\/+/g, '/')),
    ),
  );
}

/**
 * Après AuthGuard. Une route sous v1/admin sans annotation est refusée : l'oubli
 * ferme la route au lieu de l'ouvrir.
 */
@Injectable()
export class RbacGuard implements CanActivate {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(RbacService) private readonly rbac: RbacService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<
      { resource: Resource; action: Action } | 'staff' | undefined
    >(REQUIRED, [context.getHandler(), context.getClass()]);
    if (required === undefined && !isAdminRoute(context)) return true;

    const request = context.switchToHttp().getRequest<Request>();
    // Avant le contrôle des droits : un refus écrit aussi une ligne d'audit.
    await rateLimit(this.deps.redis, `admin:${authOf(request).userId}`, RATE_LIMITS.admin);
    await this.rbac.assertStaff(
      authOf(request),
      required,
      clientOf(request, this.deps.config.logHashKey),
    );
    return true;
  }
}
