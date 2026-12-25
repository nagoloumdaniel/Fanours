import { describe, expect, it } from 'vitest';
import { ENV_NAMES, envMatrix } from '@fanours/config';
import { createLogger, hashIdentifier } from '../logger.js';

function capture() {
  const lines: Record<string, unknown>[] = [];
  const destination = {
    write: (line: string) => void lines.push(JSON.parse(line) as Record<string, unknown>),
  };
  return { lines, logger: createLogger('api', 'local', 'a'.repeat(32), destination) };
}

describe('hashIdentifier', () => {
  it('produit un hash stable et non reversible', () => {
    const first = hashIdentifier('user-1', 'key');
    expect(hashIdentifier('user-1', 'key')).toBe(first);
    expect(first).toHaveLength(32);
    expect(first).not.toContain('user-1');
  });

  it('change avec la cle', () => {
    expect(hashIdentifier('user-1', 'key-a')).not.toBe(hashIdentifier('user-1', 'key-b'));
  });
});

describe('createLogger', () => {
  it('ecrit une ligne JSON avec le message et redige les secrets', () => {
    const { lines, logger } = capture();
    logger.info({ password: 'x', route: '/fr/' }, 'connexion de contact@fanours.com');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      level: 'info',
      service: 'api',
      env: 'local',
      password: '[REDACTED:key]',
      route: '/fr/',
      msg: 'connexion de c***@fanours.com',
    });
    expect(lines[0]?.['timestamp']).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
});

describe('niveau de log', () => {
  it.each(ENV_NAMES)('suit la matrice de configuration en %s', (env) => {
    const lines: string[] = [];
    const logger = createLogger('api', env, 'a'.repeat(32), {
      write: (line: string) => void lines.push(line),
    });
    logger.info({}, 'x');
    expect(lines).toHaveLength(envMatrix({ APP_ENV: env }).logLevel === 'warn' ? 0 : 1);
  });
});
