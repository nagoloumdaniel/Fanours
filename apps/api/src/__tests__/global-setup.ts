// Une seule instance PostgreSQL et Redis pour toute la suite : démarrer et migrer
// par fichier coûtait l'essentiel du temps. Chaque fichier copie la base modèle.
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { createPool, migrate, seed } from '@fanours/db';
import { GenericContainer } from 'testcontainers';
import type { TestProject } from 'vitest/node';

export const TEMPLATE_DATABASE = 'fanours_template';

export interface Stack {
  /** Base d'administration, connexion propriétaire. */
  readonly ownerUrl: string;
  readonly redisUrl: string;
  /** Mot de passe du compte applicatif `app_test`. */
  readonly appPassword: string;
}

declare module 'vitest' {
  export interface ProvidedContext {
    stack: Stack;
  }
}

export default async function setup(project: TestProject) {
  const [postgres, redis] = await Promise.all([
    new PostgreSqlContainer('postgres:16-alpine').withName(`fanours-test-${randomUUID()}`).start(),
    new GenericContainer('redis:7-alpine')
      .withName(`fanours-test-${randomUUID()}`)
      .withExposedPorts(6379)
      .start(),
  ]);
  const ownerUrl = postgres.getConnectionUri();
  const admin = createPool(ownerUrl);
  await admin.query(`CREATE DATABASE ${TEMPLATE_DATABASE}`);

  const templateUrl = new URL(ownerUrl);
  templateUrl.pathname = `/${TEMPLATE_DATABASE}`;
  const template = createPool(templateUrl.href);
  await migrate({
    directory: fileURLToPath(new URL('../../../../packages/db/migrations', import.meta.url)),
    client: template,
  });
  await seed(templateUrl.href);
  // La copie exige que personne ne soit connecté à la base modèle.
  await template.end();

  // L'application se connecte avec le rôle restreint, comme en production.
  const appPassword = randomUUID();
  await admin.query(`CREATE ROLE app_test LOGIN PASSWORD '${appPassword}' IN ROLE fanours_app`);
  await admin.end();

  project.provide('stack', {
    ownerUrl,
    redisUrl: `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`,
    appPassword,
  });
  return async () => {
    await Promise.all([postgres.stop(), redis.stop()]);
  };
}
