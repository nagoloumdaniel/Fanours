// Catalogue de démonstration, fictif : aucune marque, aucun avis, aucune rareté affichée.
// Poste local seulement. N'ajoute que ce qui manque : ne modifie ni ne supprime rien.
import { and, eq } from 'drizzle-orm';
import { createDb, createPool, withTransaction } from './client.js';
import {
  category,
  categoryTranslation,
  homeSlide,
  homeSlideTranslation,
  inventoryItem,
  priceTier,
  product,
  productTranslation,
  productVariant,
  warehouse,
} from './schema-commerce.js';

const LOCALES = ['fr-FR', 'en', 'zh-CN'] as const;
type Names = readonly [string, string, string];

const NOTICE: Names = [
  'Article de démonstration : données fictives.',
  'Demo item: fictitious data.',
  '演示商品：虚构数据。',
];

const CATEGORIES: readonly { slug: string; names: Names }[] = [
  { slug: 'demo-cuisine', names: ['Cuisine (démo)', 'Kitchen (demo)', '厨房（演示）'] },
  { slug: 'demo-bureau', names: ['Bureau (démo)', 'Office (demo)', '办公（演示）'] },
  { slug: 'demo-rangement', names: ['Rangement (démo)', 'Storage (demo)', '收纳（演示）'] },
];

// sku, catégorie, noms, MOQ, prix de gros EUR, prix au détail EUR, stock, mis en avant
const PRODUCTS: readonly [string, string, Names, number, number, number | null, number, boolean][] =
  [
    [
      'DEMO-TASSE',
      'demo-cuisine',
      ['Tasse en grès (démo)', 'Stoneware mug (demo)', '陶瓷马克杯（演示）'],
      24,
      2.4,
      6.9,
      960,
      true,
    ],
    [
      'DEMO-BOL',
      'demo-cuisine',
      ['Bol empilable (démo)', 'Stackable bowl (demo)', '叠放碗（演示）'],
      36,
      1.8,
      null,
      1440,
      false,
    ],
    [
      'DEMO-CARNET',
      'demo-bureau',
      ['Carnet cousu (démo)', 'Sewn notebook (demo)', '线装笔记本（演示）'],
      50,
      0.9,
      3.5,
      2000,
      true,
    ],
    [
      'DEMO-STYLO',
      'demo-bureau',
      ['Stylo à bille (démo)', 'Ballpoint pen (demo)', '圆珠笔（演示）'],
      100,
      0.22,
      null,
      5000,
      false,
    ],
    [
      'DEMO-BOITE',
      'demo-rangement',
      ['Boîte pliante (démo)', 'Folding box (demo)', '折叠收纳盒（演示）'],
      20,
      3.1,
      null,
      400,
      true,
    ],
    [
      'DEMO-PANIER',
      'demo-rangement',
      ['Panier tressé (démo)', 'Woven basket (demo)', '编织篮（演示）'],
      12,
      5.6,
      null,
      0,
      false,
    ],
  ];

export async function seedDemoCatalog(connectionString: string): Promise<void> {
  const pool = createPool(connectionString);
  try {
    await withTransaction(createDb(pool), async (tx) => {
      const categories = new Map<string, string>();
      for (const [position, demo] of CATEGORIES.entries()) {
        const [existing] = await tx
          .select({ id: categoryTranslation.categoryId })
          .from(categoryTranslation)
          .where(
            and(eq(categoryTranslation.locale, 'fr-FR'), eq(categoryTranslation.slug, demo.slug)),
          );
        if (existing) {
          categories.set(demo.slug, existing.id);
          continue;
        }
        const [created] = await tx
          .insert(category)
          .values({ position })
          .returning({ id: category.id });
        const id = created!.id;
        categories.set(demo.slug, id);
        await tx.insert(categoryTranslation).values(
          LOCALES.map((locale, i) => ({
            categoryId: id,
            locale,
            name: demo.names[i]!,
            slug: demo.slug,
          })),
        );
      }

      await tx
        .insert(warehouse)
        .values({ code: 'DEMO-WH', name: 'Entrepôt de démonstration', country: 'CN' })
        .onConflictDoNothing();
      const [store] = await tx.select().from(warehouse).where(eq(warehouse.code, 'DEMO-WH'));

      for (const [position, row] of PRODUCTS.entries()) {
        const [sku, categorySlug, names, moq, price, retail, stock, isFeatured] = row;
        const [created] = await tx
          .insert(product)
          .values({
            sku,
            status: 'published',
            salesModes: retail === null ? ['wholesale'] : ['wholesale', 'retail'],
            moq,
            orderMultiple: moq >= 50 ? 10 : 2,
            categoryId: categories.get(categorySlug)!,
            isFeatured,
            position,
            originCountry: 'CN',
            netWeightG: 100,
            grossWeightG: 130,
            lengthMm: 100,
            widthMm: 100,
            heightMm: 60,
          })
          .onConflictDoNothing()
          .returning({ id: product.id });
        // Déjà là : les modifications locales sont conservées.
        if (!created) continue;
        const productId = created.id;

        await tx.insert(productTranslation).values(
          LOCALES.map((locale, i) => ({
            productId,
            locale,
            name: names[i]!,
            slug: sku.toLowerCase(),
            shortDesc: NOTICE[i]!,
            description: NOTICE[i]!,
          })),
        );
        const [variant] = await tx
          .insert(productVariant)
          .values({ productId, sku: `${sku}-STD` })
          .returning({ id: productVariant.id });

        // Grille de gros : 15 % de moins à partir de cinq fois le minimum.
        const wholesale = { productId, currency: 'EUR', channel: 'wholesale' };
        await tx.insert(priceTier).values([
          { ...wholesale, minQty: moq, maxQty: moq * 5 - 1, unitPrice: price.toFixed(2) },
          { ...wholesale, minQty: moq * 5, unitPrice: (price * 0.85).toFixed(2) },
          ...(retail === null
            ? []
            : [
                {
                  productId,
                  currency: 'EUR',
                  channel: 'retail',
                  minQty: 1,
                  unitPrice: retail.toFixed(2),
                },
              ]),
        ]);
        await tx
          .insert(inventoryItem)
          .values({ warehouseId: store!.id, variantId: variant!.id, onHand: stock });
      }

      const [slide] = await tx.select({ id: homeSlide.id }).from(homeSlide).limit(1);
      if (slide) return;
      const [created] = await tx
        .insert(homeSlide)
        .values({ imageKey: 'demo/accueil.webp', linkPath: '/catalogue' })
        .returning({ id: homeSlide.id });
      const titles: Names = ['Catalogue de démonstration', 'Demo catalogue', '演示目录'];
      const actions: Names = ['Voir le catalogue', 'Browse the catalogue', '浏览目录'];
      await tx.insert(homeSlideTranslation).values(
        LOCALES.map((locale, i) => ({
          slideId: created!.id,
          locale,
          title: titles[i]!,
          ctaLabel: actions[i]!,
        })),
      );
    });
  } finally {
    await pool.end();
  }
}
