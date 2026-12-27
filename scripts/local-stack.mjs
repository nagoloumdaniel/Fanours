// Conteneurs et préparation communs au lancement local et aux tests E2E.
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('..', import.meta.url));

const docker = (args, options = {}) =>
  execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...options });

/** Le site se construit à part : seuls ses paquets sont préparés ici (`^` est pris par cmd.exe). */
export const BUILD_DEPENDENCIES =
  'exec turbo run build --filter=@fanours/api --filter=@fanours/worker --filter=@fanours/ui --filter=@fanours/i18n --filter=@fanours/contracts';

/** `pnpm` est un script .cmd sous Windows : il passe par le shell. */
export function pnpm(command, env = process.env) {
  execFileSync(`pnpm ${command}`, { cwd: root, env, shell: true, stdio: 'inherit' });
}

const exists = (name) =>
  docker(['ps', '-a', '--filter', `name=^/${name}$`, '--format', '{{.Names}}']).trim() === name;

export function removeContainer(name) {
  if (exists(name)) docker(['rm', '-f', '-v', name]);
}

/** Démarre le conteneur, en le créant au besoin. Les secrets passent par l'environnement. */
export function ensureContainer(name, image, { port, containerPort, env = {}, args = [] }) {
  if (exists(name)) {
    docker(['start', name]);
  } else {
    docker(
      [
        'run',
        '-d',
        '--name',
        name,
        '-p',
        `127.0.0.1:${port}:${containerPort}`,
        ...Object.keys(env).flatMap((key) => ['-e', key]),
        ...args,
        image,
      ],
      { env: { ...process.env, ...env } },
    );
  }
  return Number(
    docker(['port', name, `${containerPort}/tcp`])
      .trim()
      .split(':')
      .pop(),
  );
}

export async function waitFor(name, command) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      docker(['exec', name, ...command]);
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  throw new Error(`${name} ne répond pas.`);
}

/** PostgreSQL et Redis prêts, avec les comptes tirés des deux adresses de connexion. */
export async function startDatabases(prefix, env, ports) {
  const owner = new URL(env.DATABASE_MIGRATION_URL);
  const database = owner.pathname.slice(1);
  const postgresPort = ensureContainer(`${prefix}-postgres`, 'postgres:16-alpine', {
    port: ports.postgres,
    containerPort: 5432,
    env: {
      POSTGRES_USER: decodeURIComponent(owner.username),
      POSTGRES_PASSWORD: decodeURIComponent(owner.password),
      POSTGRES_DB: database,
    },
  });
  const redisPort = ensureContainer(`${prefix}-redis`, 'redis:7-alpine', {
    port: ports.redis,
    containerPort: 6379,
  });
  // TCP : le serveur d'initialisation n'écoute que sur la socket locale.
  await waitFor(`${prefix}-postgres`, ['pg_isready', '-h', '127.0.0.1', '-d', database]);
  await waitFor(`${prefix}-redis`, ['redis-cli', 'ping']);
  // Repère lu avant d'écrire des données fictives : posé dans le conteneur, jamais par le réseau.
  docker([
    'exec',
    `${prefix}-postgres`,
    'psql',
    '-U',
    decodeURIComponent(owner.username),
    '-d',
    database,
    '-c',
    `ALTER DATABASE "${database.replaceAll('"', '""')}" SET fanours.local_database = 'on'`,
  ]);
  return { postgresPort, redisPort };
}

/**
 * Antivirus facultatif (environ 3 Gio de mémoire). Sans attente : tant que clamd
 * charge ses bases, l'API refuse les dépôts.
 */
export function startAntivirus(name, port) {
  ensureContainer(name, 'clamav/clamav:1.4', {
    port,
    containerPort: 3310,
    // Un fichier qui dépasse une limite d'analyse est signalé, pas déclaré sain.
    env: { CLAMD_CONF_AlertExceedsMax: 'yes' },
    // Les bases de signatures survivent au conteneur.
    args: ['-v', `${name}:/var/lib/clamav`],
  });
}

export function run(command, args, env) {
  return spawn(command, args, { cwd: root, env, stdio: 'inherit' });
}
