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
import { proxyGate } from './common/proxy-gate.js';
import { isPageSave } from './modules/content/page-body.js';

const isPaymentWebhook = (url: string | undefined) =>
  /^\/v1\/webhooks\/payment\/?(\?|$)/i.test(url ?? '');

export async function createApp(deps: AppDeps): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(deps), {
    logger: false,
    bodyParser: false,
    // Le corps brut sert à vérifier la signature des webhooks.
    rawBody: true,
    abortOnError: false,
  });
  const { proxySecret } = deps.config;
  // Avec un secret, la porte écrit elle-même l'unique entrée de X-Forwarded-For.
  app.set('trust proxy', proxySecret ? 1 : deps.config.trustProxyHops);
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
  if (proxySecret) app.use(proxyGate(proxySecret));
  app.use(cookieParser());
  operationalRoutes(app, deps, context.metrics);
  // JSON seulement : un formulaire HTML inter-sites ne produit aucun corps.
  const json = (request: IncomingMessage) =>
    /^application\/json\b/i.test(request.headers['content-type'] ?? '');
  // Un objet du prestataire de paiement dépasse vite la limite commune.
  app.useBodyParser('json', {
    limit: '256kb',
    type: (request: IncomingMessage) => json(request) && isPaymentWebhook(request.url),
  });
  app.useBodyParser('json', {
    limit: '16kb',
    // L'enregistrement d'une page éditoriale est lu plus loin, après l'authentification.
    type: (request: IncomingMessage) =>
      json(request) && !isPageSave(request.method, request.url) && !isPaymentWebhook(request.url),
  });
  app.enableCors({ origin: [...deps.config.corsOrigins], credentials: true });
  app.useGlobalFilters(new ApiErrorFilter(deps.logger));
  return app;
}
