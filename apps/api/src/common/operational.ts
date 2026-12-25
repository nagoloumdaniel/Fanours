import type { Metrics } from '@fanours/observability';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import type { AppDeps } from './deps.js';

const PROBE_TIMEOUT_MS = 2_000;

async function probe(check: () => Promise<unknown>): Promise<'ok' | 'ko'> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), PROBE_TIMEOUT_MS);
  });
  try {
    await Promise.race([check(), timeout]);
    return 'ok';
  } catch {
    return 'ko';
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Sondes de la plateforme, hors des gardes de session. Aucun détail de panne
 * ne sort. Les métriques ne sont servies qu'en local et en test : ailleurs,
 * rien ne les protège.
 */
export function operationalRoutes(
  app: NestExpressApplication,
  deps: AppDeps,
  metrics: Metrics,
): void {
  const server = app.getHttpAdapter().getInstance();
  server.get('/healthz', (_request, response) => {
    response.json({ status: 'ok' });
  });
  server.get('/readyz', async (_request, response) => {
    const [database, redis] = await Promise.all([
      probe(() => deps.db.execute(sql`select 1`)),
      probe(() => deps.redis.ping()),
    ]);
    const ready = database === 'ok' && redis === 'ok';
    response
      .status(ready ? 200 : 503)
      .json({ status: ready ? 'ready' : 'degraded', checks: { database, redis } });
  });
  if (deps.config.appEnv === 'local' || deps.config.appEnv === 'test') {
    server.get('/v1/metrics', (_request, response) => {
      response.type('text/plain; version=0.0.4').send(metrics.render());
    });
  }
}
