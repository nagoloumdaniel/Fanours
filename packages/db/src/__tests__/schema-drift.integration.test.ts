import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { tables as core } from '../schema.js';
import { commerceTables } from '../schema-commerce.js';
import { complianceTables } from '../schema-compliance.js';
import { businessTables } from '../schema-business.js';
import { contentTables } from '../schema-content.js';
import { startDatabase, type TestDatabase } from './support.js';

const tables = {
  ...core,
  ...commerceTables,
  ...complianceTables,
  ...businessTables,
  ...contentTables,
};
let database: TestDatabase;

const normalize = (type: string) =>
  type.replace('bigserial', 'bigint').replace('character(', 'char(').replace(', ', ',');

beforeAll(async () => {
  database = await startDatabase();
});
afterAll(async () => {
  await database.stop();
});

describe('schema Drizzle', () => {
  it.each(Object.values(tables).map((table) => [getTableConfig(table).name, table] as const))(
    '%s correspond au SQL',
    async (name, table) => {
      const { rows } = await database.pool.query<{ name: string; type: string; notNull: boolean }>(
        `SELECT attname AS name, format_type(atttypid, atttypmod) AS type,
                attnotnull AS "notNull"
           FROM pg_attribute
          WHERE attrelid = to_regclass($1) AND attnum > 0 AND NOT attisdropped`,
        [`public."${name}"`],
      );
      const config = getTableConfig(table);
      const composite = config.primaryKeys.flatMap((key) => key.columns.map((c) => c.name));
      const declared = config.columns.map((column) => ({
        name: column.name,
        type: normalize(column.getSQLType()),
        notNull: column.notNull || composite.includes(column.name),
      }));
      const actual = rows.map((row) => ({ ...row, type: normalize(row.type) }));
      const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
      expect(declared.sort(byName)).toEqual(actual.sort(byName));
    },
  );
});
