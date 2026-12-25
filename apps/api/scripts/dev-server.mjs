// Serveur d'API pour le poste local et les tests E2E, jamais en préproduction ou production.
// Seule différence avec main.ts : les e-mails sont écrits dans MAIL_DIR au lieu d'être perdus.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createDb, createPool } from '@fanours/db';
import { createLogger } from '@fanours/observability';
import { Redis } from 'ioredis';
import { loadConfig } from '../dist/common/config.js';
import { createApp } from '../dist/create-app.js';

const { app: config, databaseUrl, redisUrl } = loadConfig(process.env);
if (config.appEnv !== 'local' && config.appEnv !== 'test') {
  throw new Error('dev-server : APP_ENV doit valoir local ou test.');
}
const mailDir = process.env['MAIL_DIR'];
if (!mailDir) throw new Error('dev-server : MAIL_DIR est requis.');
await mkdir(mailDir, { recursive: true });

let sent = 0;
const app = await createApp({
  config,
  logger: createLogger('api', config.appEnv, config.logHashKey),
  db: createDb(createPool(databaseUrl)),
  redis: new Redis(redisUrl),
  mailer: {
    send: async (message) => {
      const file = join(mailDir, `${Date.now()}-${sent++}-${message.kind}.json`);
      await writeFile(file, JSON.stringify(message, null, 2));
      // Le contenu porte des jetons : seul le chemin s'affiche.
      process.stdout.write(`E-mail écrit dans ${file}\n`);
    },
  },
});
const port = Number(process.env['PORT'] ?? 4000);
await app.listen(port, '127.0.0.1');
process.stdout.write(`API prête sur http://127.0.0.1:${port}\n`);
