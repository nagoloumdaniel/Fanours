import { describe, expect, it } from 'vitest';
import { createPool } from '../client.js';

describe('createPool', () => {
  it('survit a la perte d une connexion inactive', async () => {
    const pool = createPool('postgres://personne@127.0.0.1:1/aucune');
    expect(() => pool.emit('error', new Error('coupure'))).not.toThrow();
    await pool.end();
  });
});
