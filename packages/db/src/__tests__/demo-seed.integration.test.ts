import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedDemoCatalog } from '../demo-seed.js';
import { startDatabase, type TestDatabase } from './support.js';

let database: TestDatabase;

const local = () => ({
  APP_ENV: 'local',
  DATABASE_URL: database.url,
  DATABASE_MIGRATION_URL: database.url,
});
const seedDemo = () => seedDemoCatalog(database.url, local());

beforeAll(async () => {
  database = await startDatabase();
});
afterAll(async () => {
  await database.stop();
});

const counts = async () =>
  (
    await database.pool.query<Record<string, number>>(`
      SELECT (SELECT count(*) FROM category)::int AS categories,
             (SELECT count(*) FROM product)::int AS products,
             (SELECT count(*) FROM price_tier)::int AS tiers,
             (SELECT count(*) FROM inventory_item)::int AS items,
             (SELECT count(*) FROM home_slide)::int AS slides`)
  ).rows[0];

describe('catalogue de démonstration', () => {
  it('refuse toute base qui n’est pas sûrement locale', async () => {
    const remote = 'postgres://app:x@db.example.test:5432/fanours';
    for (const env of [
      { ...local(), APP_ENV: 'production' },
      { ...local(), DATABASE_MIGRATION_URL: remote },
      { ...local(), DATABASE_URL: remote },
      { ...local(), DATABASE_URL: `${database.url}?host=db.example.test` },
      { ...local(), DATABASE_MIGRATION_URL: undefined },
    ]) {
      await expect(seedDemoCatalog(database.url, env)).rejects.toThrow(/locale/);
    }
    await expect(seedDemoCatalog(remote, local())).rejects.toThrow(/locale/);
    // Adresses locales, mais sans le repère : une base distante derrière un tunnel.
    await expect(seedDemo()).rejects.toThrow(/repère/);
    expect((await counts())?.['products']).toBe(0);
    await database.pool.query(
      `DO $$ BEGIN EXECUTE format('ALTER DATABASE %I SET fanours.local_database = %L',
         current_database(), 'on'); END $$`,
    );
  });

  it('se rejoue sans rien ajouter ni écraser', async () => {
    await seedDemo();
    const first = await counts();
    expect(first).toEqual({ categories: 3, products: 6, tiers: 14, items: 6, slides: 1 });
    await database.pool.query(`UPDATE product SET position = 99 WHERE sku = 'DEMO-TASSE'`);
    await seedDemo();
    expect(await counts()).toEqual(first);
    const kept = await database.pool.query(`SELECT position FROM product WHERE sku = 'DEMO-TASSE'`);
    expect(kept.rows).toEqual([{ position: 99 }]);
  });
});
