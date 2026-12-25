import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '@fanours/db';
import { searchQuery } from '../modules/search/contracts.js';
import { SearchService } from '../modules/search/search.service.js';
import { dataOf, product, idOf, staff } from './catalog-support.js';
import { Client, startHarness, type Harness } from './support.js';

let h: Harness;

interface Result {
  readonly items: { sku: string; unitAmountMinor: number | null }[];
  readonly nextCursor: string | null;
  readonly total: number;
  readonly facets: {
    categories: { slug: string; count: number }[];
    salesModes: { value: string; count: number }[];
  };
}

const search = async (query: string) =>
  dataOf<Result>(await new Client(h).get(`/v1/search?${query}`));
const skus = (result: Result) => result.items.map((item) => item.sku);

/** Produits préparés avec la connexion propriétaire : la publication est testée ailleurs. */
async function add(
  sku: string,
  names: [string, string, string],
  price: number,
  category: string,
  extra = '',
) {
  const item = product(sku);
  const { rows } = await h.owner.query<{ id: string }>(
    `INSERT INTO product (sku, status, sales_modes, moq, order_multiple, category_id,
       origin_country, net_weight_g, gross_weight_g, length_mm, width_mm, height_mm)
     VALUES ($1, $2, '{wholesale}', $3, $3, $4, 'CN', 1, 1, 1, 1, 1) RETURNING id`,
    [sku, extra === 'draft' ? 'draft' : 'published', item.moq, category],
  );
  const id = rows[0]!.id;
  for (const [i, locale] of ['fr-FR', 'en', 'zh-CN'].entries()) {
    await h.owner.query(
      `INSERT INTO product_translation (product_id, locale, name, slug) VALUES ($1, $2, $3, $4)`,
      [id, locale, names[i], sku.toLowerCase()],
    );
  }
  await h.owner.query(
    `INSERT INTO price_tier (product_id, channel, currency, min_qty, unit_price)
     VALUES ($1, 'wholesale', 'EUR', 6, $2)`,
    [id, price],
  );
}

beforeAll(async () => {
  h = await startHarness();
  const manager = await staff(h, 'recherche@example.test', 'catalog_manager');
  const category = async (slug: string) =>
    idOf(
      await manager.post('/v1/admin/categories', {
        translations: {
          'fr-FR': { name: slug, slug },
          en: { name: slug, slug },
          'zh-CN': { name: slug, slug },
        },
      }),
    );
  const kitchen = await category('cuisine');
  const office = await category('bureau');
  await add('TASSE-1', ['Tasse émaillée', 'Enamel mug', '搪瓷杯子'], 3, kitchen);
  await add('BOL-1', ['Bol en grès', 'Stoneware bowl', '陶瓷碗'], 5, kitchen);
  await add('STYLO-1', ['Stylo 100% recyclé', 'Recycled pen', '圆珠笔'], 1, office);
  await add('CACHE-1', ['Tasse cachée', 'Hidden mug', '隐藏杯子'], 1, office, 'draft');
});
afterAll(async () => {
  await h.stop();
});

describe('coût d’une recherche', () => {
  it('calcule le catalogue une seule fois par requête', async () => {
    const db = createDb(h.appPool);
    let statements = 0;
    const counted = new Proxy(db, {
      get(target, key) {
        if (key === 'execute') {
          return (query: Parameters<typeof target.execute>[0]) => {
            statements += 1;
            return target.execute(query);
          };
        }
        return Reflect.get(target, key) as unknown;
      },
    });
    const service = new SearchService({ db: counted } as never);
    await service.search(searchQuery.parse({}));
    expect(statements).toBe(1);
  });
});

describe('recherche', () => {
  it('ignore les accents, accepte un préfixe et le chinois, et cache les brouillons', async () => {
    expect(skus(await search('q=emaill'))).toEqual(['TASSE-1']);
    expect(skus(await search('q=EMAILLEE'))).toEqual(['TASSE-1']);
    expect(skus(await search(`locale=zh-CN&q=${encodeURIComponent('杯子')}`))).toEqual(['TASSE-1']);
    expect(skus(await search('q=bol-1'))).toEqual(['BOL-1']);
  });

  it('traite la saisie comme du texte, jamais comme une syntaxe', async () => {
    for (const q of ["'", '& | !', ':*', '%', '_', "a'; DROP TABLE product;--"]) {
      const reply = await new Client(h).get(`/v1/search?q=${encodeURIComponent(q)}`);
      expect(reply.status).toBe(200);
    }
    expect(skus(await search(`q=${encodeURIComponent('100%')}`))).toEqual(['STYLO-1']);
    expect((await search('q=%25')).total).toBe(1);
  });

  it('filtre, trie par prix et compte les facettes', async () => {
    const all = await search('sort=price_asc');
    expect(skus(all)).toEqual(['STYLO-1', 'TASSE-1', 'BOL-1']);
    expect(all.items[0]?.unitAmountMinor).toBe(100);
    expect(skus(await search('sort=price_desc&category=cuisine'))).toEqual(['BOL-1', 'TASSE-1']);
    expect(skus(await search('minPrice=200&maxPrice=400'))).toEqual(['TASSE-1']);
    expect((await search('inStock=true')).total).toBe(0);
    const narrowed = await search('category=bureau');
    expect(narrowed.facets.categories).toMatchObject([
      { slug: 'bureau', count: 1 },
      { slug: 'cuisine', count: 2 },
    ]);
    expect(narrowed.facets.salesModes).toEqual([{ value: 'wholesale', count: 1 }]);
  });

  it.each(['newest', 'price_asc', 'price_desc', 'position', 'availability', 'relevance'])(
    'pagine sans doublon ni trou avec le tri %s',
    async (sort) => {
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const page: Result = await search(
          `sort=${sort}&limit=1${cursor ? `&cursor=${cursor}` : ''}`,
        );
        seen.push(...skus(page));
        cursor = page.nextCursor;
      } while (cursor !== null && seen.length < 10);
      expect([...seen].sort()).toEqual(['BOL-1', 'STYLO-1', 'TASSE-1']);
    },
  );

  it('refuse un curseur falsifié ou d’un autre tri', async () => {
    const first = await search('sort=price_asc&limit=1');
    for (const query of [`sort=newest&cursor=${first.nextCursor}`, 'cursor=bm9u', 'limit=500']) {
      expect((await new Client(h).get(`/v1/search?${query}`)).status).toBe(400);
    }
  });
});
