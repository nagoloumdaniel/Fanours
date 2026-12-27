import { describe, expect, it } from 'vitest';
import { assertStatementTimeout, createPool } from '../client.js';

describe('createPool', () => {
  it('survit a la perte d une connexion inactive', async () => {
    const pool = createPool('postgres://personne@127.0.0.1:1/aucune');
    expect(() => pool.emit('error', new Error('coupure'))).not.toThrow();
    await pool.end();
  });

  it('borne la durée de chaque requête', async () => {
    const pool = createPool('postgres://personne@127.0.0.1:1/aucune');
    expect(pool.options.statement_timeout).toBe(10_000);
    await pool.end();
  });

  it('ne l’envoie pas au pooler de Neon, qui refuserait la connexion', async () => {
    const pooled = createPool('postgres://a:b@ep-x-pooler.eu-central-1.aws.neon.tech/db');
    const direct = createPool('postgres://a:b@ep-x.eu-central-1.aws.neon.tech/db');
    expect(pooled.options.statement_timeout).toBeUndefined();
    expect(direct.options.statement_timeout).toBe(10_000);
    await pooled.end();
    await direct.end();
  });
});

describe('assertStatementTimeout', () => {
  const server = (rows: unknown[]) => ({ query: () => Promise.resolve({ rows }) });

  it('accepte une borne posée', async () => {
    await expect(assertStatementTimeout(server([{ statement_timeout: '10s' }]))).resolves.toBe(
      undefined,
    );
  });

  it.each([[[{ statement_timeout: '0' }]], [[]]])('refuse de démarrer avec %j', async (rows) => {
    await expect(assertStatementTimeout(server(rows))).rejects.toThrow(/statement_timeout/);
  });
});
