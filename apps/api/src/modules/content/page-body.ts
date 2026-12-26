// Une page en trois langues dépasse la limite commune de 16 ko. Sa lecture est plus large, et
// n'a lieu qu'après la session, le second facteur, la permission et le jeton anti-CSRF.
import {
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import type { Request } from 'express';
import { from, switchMap } from 'rxjs';
import { ApiError } from '../../common/errors.js';

/** Trois corps de 10 000 caractères, chinois compris, plus les titres. */
const LIMIT = 128 * 1024;

/** Vrai pour la seule requête que la lecture commune doit laisser passer. */
export const isPageSave = (method: string | undefined, url: string | undefined): boolean =>
  method === 'PUT' && /^\/v1\/admin\/content\/pages\/[^/?]+\/?(\?|$)/i.test(url ?? '');

async function read(request: Request): Promise<unknown> {
  if (!request.is('application/json')) throw new ApiError('validation_failed');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > LIMIT) throw new ApiError('payload_too_large');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    throw new ApiError('validation_failed');
  }
}

@Injectable()
export class PageBodyInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler) {
    const request = context.switchToHttp().getRequest<Request>();
    return from(read(request)).pipe(
      switchMap((body) => {
        request.body = body;
        return next.handle();
      }),
    );
  }
}
