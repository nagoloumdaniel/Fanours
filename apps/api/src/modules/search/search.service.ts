import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { fromMinorUnits, numericToMinor, type CurrencyCode } from '@fanours/pricing';
import { z } from 'zod';
import { assertCurrency } from '../../common/currency.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import type { SearchQuery } from './contracts.js';

type Sort = NonNullable<SearchQuery['sort']>;

/** Clé de tri croissante ; l'identifiant départage les ex æquo. */
const SORT_KEYS: Record<Sort, SQL> = {
  relevance: sql`-rank`,
  newest: sql`-extract(epoch FROM created_at)`,
  price_asc: sql`coalesce(unit_price, 100000000000000)`,
  price_desc: sql`coalesce(-unit_price, 100000000000000)`,
  availability: sql`(NOT in_stock)::int::numeric`,
  position: sql`position::numeric`,
};

const cursorShape = z.tuple([z.string(), z.string().regex(/^-?\d+(\.\d+)?$/), z.uuid()]);

function readCursor(cursor: string, sort: Sort) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw new ApiError('validation_failed');
  }
  const [from, key, id] = cursorShape.parse(parsed);
  if (from !== sort) throw new ApiError('validation_failed');
  return { key, id };
}

/** Chaque mot devient un préfixe ; `quote_literal` neutralise la syntaxe tsquery. */
function tsQuery(words: readonly string[]): SQL {
  if (words.length === 0) return sql`NULL::tsquery`;
  return sql.join(
    words.map((word) => sql`to_tsquery('simple', quote_literal(fold_text(${word})) || ':*')`),
    sql` && `,
  );
}

interface Row {
  id: string;
  sku: string;
  slug: string;
  name: string;
  shortDesc: string;
  categoryId: string | null;
  salesModes: ('wholesale' | 'retail')[];
  moq: number;
  isFeatured: boolean;
  inStock: boolean;
  imageKey: string | null;
  channel: 'wholesale' | 'retail';
  unitPrice: string | null;
  sortKey: string;
}

@Injectable()
export class SearchService {
  constructor(@Inject(DEPS) private readonly deps: AppDeps) {}

  async search(query: SearchQuery) {
    const { locale, q, currency, limit } = query;
    const code: CurrencyCode = currency;
    await assertCurrency(this.deps.db, code);
    const sort = query.sort ?? (q ? 'relevance' : 'newest');
    const matched = this.matched(query, code);
    const after = query.cursor === undefined ? undefined : readCursor(query.cursor, sort);

    const wanted = query.category;
    // Une catégorie inclut ses sous-catégories.
    const inCategory = wanted
      ? sql`category_id IN (
          SELECT c.id FROM category c
            JOIN category_translation ct
              ON ct.category_id IN (c.id, c.parent_id) AND ct.locale = ${locale}
           WHERE ct.slug IN (${sql.join(
             wanted.map((value) => sql`${value}`),
             sql`, `,
           )}))`
      : sql`true`;
    const inMode = query.salesMode ? sql`${query.salesMode} = ANY(sales_modes)` : sql`true`;

    // Une seule requête : `matched`, lu plusieurs fois, n'est calculé qu'une fois.
    const result = await this.deps.db.execute<{
      rows: Row[];
      total: number;
      categories: { slug: string; name: string; count: number }[];
      salesModes: { value: 'wholesale' | 'retail'; count: number }[];
    }>(sql`
      WITH ${matched}, keyed AS (
        SELECT *, ${SORT_KEYS[sort]} AS sort_key FROM matched WHERE ${inCategory} AND ${inMode}
      ), page AS (
        SELECT * FROM keyed
         WHERE ${after ? sql`(sort_key, id) > (${after.key}::numeric, ${after.id}::uuid)` : sql`true`}
         ORDER BY sort_key, id
         LIMIT ${limit + 1}
      )
      SELECT
        coalesce((SELECT json_agg(json_build_object(
            'id', id, 'sku', sku, 'slug', slug, 'name', name, 'shortDesc', short_desc,
            'categoryId', category_id, 'salesModes', sales_modes, 'moq', moq,
            'isFeatured', is_featured, 'inStock', in_stock, 'imageKey', image_key,
            'channel', channel, 'unitPrice', unit_price::text, 'sortKey', sort_key::text
          ) ORDER BY sort_key, id) FROM page), '[]') AS rows,
        (SELECT count(*)::int FROM keyed) AS total,
        -- Chaque facette ignore son propre filtre : les autres choix restent visibles.
        coalesce((SELECT json_agg(f ORDER BY f.name) FROM (
          SELECT ct.slug, ct.name, count(*)::int AS count
            FROM matched m
            JOIN category_translation ct ON ct.category_id = m.category_id AND ct.locale = ${locale}
           WHERE ${inMode}
           GROUP BY ct.slug, ct.name) f), '[]') AS categories,
        coalesce((SELECT json_agg(f ORDER BY f.value) FROM (
          SELECT mode AS value, count(*)::int AS count
            FROM matched, unnest(sales_modes) AS mode
           WHERE ${inCategory}
           GROUP BY mode) f), '[]') AS "salesModes"`);

    const found = result.rows[0]!;
    const { total, categories, salesModes } = found;
    const rows = found.rows.slice(0, limit);
    const last = rows.at(-1);
    return {
      items: rows.map((row) => ({
        id: row.id,
        sku: row.sku,
        slug: row.slug,
        name: row.name,
        shortDesc: row.shortDesc,
        categoryId: row.categoryId,
        salesModes: row.salesModes,
        moq: row.moq,
        isFeatured: row.isFeatured,
        inStock: row.inStock,
        imageKey: row.imageKey,
        channel: row.channel,
        unitAmountMinor: row.unitPrice === null ? null : numericToMinor(row.unitPrice, code),
        currency: code,
      })),
      nextCursor:
        found.rows.length > limit && last
          ? Buffer.from(JSON.stringify([sort, last.sortKey, last.id])).toString('base64url')
          : null,
      total,
      facets: { categories, salesModes },
    };
  }

  /** CTE des produits publiés correspondant à tout sauf catégorie et canal. */
  private matched(query: SearchQuery, currency: CurrencyCode): SQL {
    const { locale, q, salesMode, featured, inStock, minPrice, maxPrice } = query;
    const words = (q ?? '').match(/[\p{L}\p{N}]+/gu)?.slice(0, 8) ?? [];
    const channel = salesMode ?? 'wholesale';
    const decimal = (minor: number) => fromMinorUnits(minor, currency);
    // Sous-chaîne littérale : les jokers saisis sont échappés.
    const pattern = sql`'%' || replace(replace(replace(fold_text(${q ?? ''}),
      '\\', '\\\\'), '%', '\\%'), '_', '\\_') || '%'`;
    const haystack = sql`fold_text(t.name || ' ' || t.short_desc)`;

    const filters = [
      sql`p.status = 'published'`,
      q
        ? sql`(t.search_vector @@ (${tsQuery(words)}) OR ${haystack} LIKE ${pattern}
               OR p.sku = upper(${q}))`
        : undefined,
      featured === undefined ? undefined : sql`p.is_featured = ${featured}`,
      inStock ? sql`stock.in_stock` : undefined,
      minPrice === undefined ? undefined : sql`price.unit_price >= ${decimal(minPrice)}`,
      maxPrice === undefined ? undefined : sql`price.unit_price <= ${decimal(maxPrice)}`,
    ].filter((clause) => clause !== undefined);

    const rank = q
      ? sql`round((coalesce(ts_rank(t.search_vector, ${tsQuery(words)}), 0)
             + CASE WHEN ${haystack} LIKE ${pattern} THEN 1 ELSE 0 END)::numeric, 6)`
      : sql`0::numeric`;

    return sql`matched AS (
      SELECT p.id, p.sku, p.category_id, p.sales_modes, p.moq, p.is_featured, p.position,
             p.created_at, t.slug, t.name, t.short_desc, price.unit_price, mode.channel,
             stock.in_stock, media.storage_key AS image_key, ${rank} AS rank
        FROM product p
        JOIN product_translation t ON t.product_id = p.id AND t.locale = ${locale}
        CROSS JOIN LATERAL (
          SELECT CASE WHEN ${channel} = ANY(p.sales_modes) THEN ${channel}
                      ELSE p.sales_modes[1] END AS channel
        ) mode
        LEFT JOIN LATERAL (
          SELECT unit_price FROM price_tier
           WHERE product_id = p.id AND variant_id IS NULL AND channel = mode.channel
             AND currency = ${currency}
             AND valid_from <= now() AND (valid_to IS NULL OR valid_to > now())
           ORDER BY min_qty LIMIT 1
        ) price ON true
        CROSS JOIN LATERAL (
          SELECT coalesce(sum(i.on_hand - i.reserved - i.damaged - i.in_quality_control
                              - i.safety_stock) > 0, false) AS in_stock
            FROM product_variant v
            JOIN inventory_item i ON i.variant_id = v.id
           WHERE v.product_id = p.id AND v.is_active
        ) stock
        LEFT JOIN LATERAL (
          SELECT storage_key FROM product_media
           WHERE product_id = p.id AND media_type = 'image'
           ORDER BY position, id LIMIT 1
        ) media ON true
       WHERE ${sql.join(filters, sql` AND `)}
    )`;
  }
}
