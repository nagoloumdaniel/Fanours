import {
  Inject,
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { raw, type Request, type Response } from 'express';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { RATE_LIMITS, rateLimit } from '../../common/rate-limit.js';
import { authOf } from '../auth/auth.controller.js';
import { MAX_UPLOAD_BYTES, UPLOAD_TYPES } from './files.js';

const parse = raw({ limit: MAX_UPLOAD_BYTES, type: [...UPLOAD_TYPES] });

/**
 * Le corps de 10 Mo n'est lu qu'ici, donc après les gardes (session, Origin,
 * jeton CSRF) et la limite de débit : un anonyme ne fait rien mettre en mémoire.
 */
@Injectable()
export class UploadBody implements NestInterceptor {
  constructor(@Inject(DEPS) private readonly deps: AppDeps) {}

  async intercept(context: ExecutionContext, next: CallHandler) {
    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    await rateLimit(this.deps.redis, `upload:${authOf(request).userId}`, RATE_LIMITS.upload);
    await new Promise<void>((resolve, reject) => {
      parse(request, http.getResponse<Response>(), (error?: unknown) => {
        if (error instanceof Error) reject(error);
        else resolve();
      });
    });
    return next.handle();
  }
}
