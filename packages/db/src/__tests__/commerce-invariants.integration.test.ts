import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPool } from '../client.js';
import { createAppLogin, startDatabase, type TestDatabase } from './support.js';

let database: TestDatabase;
let app: Pool;
let product: string;
let variant: string;

beforeAll(async () => {
  database = await startDatabase();
  app = createPool(await createAppLogin(database));
  const created = await database.pool.query<{ id: string }>(
    `INSERT INTO product (sku, sales_modes, moq, order_multiple, origin_country,
       net_weight_g, gross_weight_g, length_mm, width_mm, height_mm)
     VALUES ('T-1', '{wholesale}', 6, 6, 'CN', 100, 120, 10, 10, 10) RETURNING id`,
  );
  product = created.rows[0]!.id;
  const found = await database.pool.query<{ id: string }>(
    `INSERT INTO product_variant (product_id, sku) VALUES ($1, 'T-1-A') RETURNING id`,
    [product],
  );
  variant = found.rows[0]!.id;
});
afterAll(async () => {
  await app.end();
  await database.stop();
});

const tier = (min: number, max: number | null, pool: Pool = database.pool) =>
  pool.query(
    `INSERT INTO price_tier (product_id, channel, currency, min_qty, max_qty, unit_price)
     VALUES ($1, 'wholesale', 'EUR', $2, $3, 10)`,
    [product, min, max],
  );

describe('invariants du catalogue et du stock', () => {
  it('refuse deux paliers qui se chevauchent', async () => {
    await tier(6, 11);
    await tier(12, null);
    await expect(tier(10, 20)).rejects.toThrow(/ex_price_tier_overlap/);
  });

  it('refuse à l’application un prix écrit sans approbation exécutée', async () => {
    await expect(tier(1, 5, app)).rejects.toThrow(/sans approbation/);
    await expect(app.query('UPDATE price_tier SET unit_price = 1')).rejects.toThrow(/permission/);
  });

  it('refuse un stock réservé supérieur au stock présent', async () => {
    const warehouse = await database.pool.query<{ id: string }>(
      `INSERT INTO warehouse (code, name, country) VALUES ('T', 'Test', 'CN') RETURNING id`,
    );
    await expect(
      database.pool.query(
        `INSERT INTO inventory_item (warehouse_id, variant_id, on_hand, reserved)
         VALUES ($1, $2, 1, 2)`,
        [warehouse.rows[0]!.id, variant],
      ),
    ).rejects.toThrow(/ck_inventory_item_no_oversell/);
  });

  it('refuse un lien de carrousel qui sort du site', async () => {
    for (const link of ['//evil.test', 'https://evil.test', 'javascript:alert(1)', '/\\evil']) {
      await expect(
        database.pool.query(`INSERT INTO home_slide (image_key, link_path) VALUES ('k', $1)`, [
          link,
        ]),
      ).rejects.toThrow(/ck_home_slide_link/);
    }
  });

  it('interdit à l’application de supprimer un produit ou de réécrire un mouvement', async () => {
    await expect(app.query('DELETE FROM product WHERE id = $1', [product])).rejects.toThrow(
      /permission/,
    );
    await expect(app.query('DELETE FROM inventory_movement')).rejects.toThrow(/permission/);
  });
});
