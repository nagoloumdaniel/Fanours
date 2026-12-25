import { describe, expect, it } from 'vitest';
import { createPool } from '../client.js';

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
});
