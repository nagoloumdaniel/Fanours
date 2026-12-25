import 'reflect-metadata';
import type { IncomingMessage } from 'node:http';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module.js';
import type { AppDeps } from './common/deps.js';
import { ApiErrorFilter } from './common/errors.js';
import { requestContext } from './common/http.js';
import { operationalRoutes } from './common/operational.js';
import { MAX_UPLOAD_BYTES, UPLOAD_PATH, UPLOAD_TYPES } from './modules/business/files.js';

export async function createApp(deps: AppDeps): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(deps), {
    logger: false,
    bodyParser: false,
    // Le corps brut sert à vérifier la signature des webhooks.
    rawBody: true,
    abortOnError: false,
  });
  app.set('trust proxy', deps.config.trustProxyHops);
  const context = requestContext(deps.logger);
  app.use(context.handler);
  // L'API ne sert que du JSON : rien n'est chargeable ni intégrable.
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
      },
      frameguard: { action: 'deny' },
      hsts: { maxAge: 63_072_000, includeSubDomains: true, preload: true },
    }),
  );
  app.use(cookieParser());
  operationalRoutes(app, deps, context.metrics);
  // JSON seulement : un formulaire HTML inter-sites ne produit aucun corps.
  app.useBodyParser('json', { limit: '16kb' });
  // Seul le dépôt d'un justificatif accepte un fichier, et pas plus de 10 Mo.
  app.useBodyParser('raw', {
    limit: MAX_UPLOAD_BYTES,
    type: (request: IncomingMessage) =>
      request.url?.split('?')[0] === UPLOAD_PATH &&
      (UPLOAD_TYPES as readonly string[]).includes(request.headers['content-type'] ?? ''),
  });
  app.enableCors({ origin: [...deps.config.corsOrigins], credentials: true });
  app.useGlobalFilters(new ApiErrorFilter(deps.logger));
  return app;
}
