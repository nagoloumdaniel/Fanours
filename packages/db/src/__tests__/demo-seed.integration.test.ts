import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedDemoCatalog } from '../demo-seed.js';
import { startDatabase, type TestDatabase } from './support.js';

let database: TestDatabase;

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
  it('se rejoue sans rien ajouter ni écraser', async () => {
    await seedDemoCatalog(database.url);
    const first = await counts();
    expect(first).toEqual({ categories: 3, products: 6, tiers: 14, items: 6, slides: 1 });
    await database.pool.query(`UPDATE product SET position = 99 WHERE sku = 'DEMO-TASSE'`);
    await seedDemoCatalog(database.url);
    expect(await counts()).toEqual(first);
    const kept = await database.pool.query(`SELECT position FROM product WHERE sku = 'DEMO-TASSE'`);
    expect(kept.rows).toEqual([{ position: 99 }]);
  });
});
