import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PERMISSIONS } from '@fanours/domain';
import { seed } from '../seed.js';
import { startDatabase, type TestDatabase } from './support.js';

let database: TestDatabase;

const count = async (table: string) =>
  (await database.pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM "${table}"`)).rows[0]
    ?.n;

beforeAll(async () => {
  database = await startDatabase();
});
afterAll(async () => {
  await database.stop();
});

describe('seed', () => {
  it('seme la matrice sans compte de demonstration par defaut', async () => {
    await seed(database.url);
    const expected = Object.values(PERMISSIONS)
      .flatMap((resources) => Object.values(resources))
      .flat().length;
    expect(await count('role')).toBe(9);
    expect(await count('permission')).toBe(expected);
    expect(await count('user')).toBe(0);
  });

  it('est rejouable avec le compte de demonstration', async () => {
    await seed(database.url, { demoUser: true });
    await seed(database.url, { demoUser: true });
    expect(await count('user')).toBe(1);
    expect(await count('user_role')).toBe(1);
  });
});
