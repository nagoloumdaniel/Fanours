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
import { isPageSave } from './modules/content/page-body.js';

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
  app.useBodyParser('json', {
    limit: '16kb',
    // L'enregistrement d'une page éditoriale est lu plus loin, après l'authentification.
    type: (request: IncomingMessage) =>
      /^application\/json\b/i.test(request.headers['content-type'] ?? '') &&
      !isPageSave(request.method, request.url),
  });
  app.enableCors({ origin: [...deps.config.corsOrigins], credentials: true });
  app.useGlobalFilters(new ApiErrorFilter(deps.logger));
  return app;
}
