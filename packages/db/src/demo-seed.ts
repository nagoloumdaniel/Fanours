// Catalogue de démonstration, fictif : aucune marque, aucun avis, aucune rareté affichée.
// Poste local seulement. N'ajoute que ce qui manque : ne modifie ni ne supprime rien.
import { and, eq } from 'drizzle-orm';
import { createDb, createPool, withTransaction, type Transaction } from './client.js';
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
  shippingRate,
  warehouse,
} from './schema-commerce.js';
import { user } from './schema.js';
import { fxRate, tradeCountry, tradeRule, tradeRuleVersion } from './schema-compliance.js';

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

// Taux et règles INVENTÉS pour l'écran local : aucune valeur ne décrit un pays ni un marché.
const DEMO_SOURCE = {
  sourceUrl: 'https://example.invalid/donnee-fictive',
  sourceAuthority: 'DONNÉE FICTIVE',
  sourceTitle: 'Démonstration locale, sans valeur juridique',
  sourceConsultedAt: '2000-01-01',
};
const DEMO_RULES = [
  { key: 'demo-fr-vat', countryCode: 'FR', ruleType: 'vat', rateBps: 1111, certainty: 'estimated' },
  {
    key: 'demo-fr-duty',
    countryCode: 'FR',
    ruleType: 'duty',
    rateBps: 222,
    certainty: 'estimated',
  },
  {
    key: 'demo-cm-vat',
    countryCode: 'CM',
    ruleType: 'vat',
    rateBps: null,
    certainty: 'incomplete',
  },
];
// « ZZ » n'est attribué à aucun pays : seul ce pays fictif a des règles « validées », pour
// parcourir la commande en local sans rien affirmer sur un marché réel.
const DEMO_COUNTRY = 'ZZ';
const DEMO_VALIDATOR = 'validateur-fictif@example.invalid';

async function seedDemoOrderCountry(tx: Transaction): Promise<void> {
  await tx
    .insert(tradeCountry)
    .values({ code: DEMO_COUNTRY, salesStatus: 'open' })
    .onConflictDoNothing();
  // Compte sans mot de passe : il ne peut pas se connecter, il ne sert que de signataire.
  await tx
    .insert(user)
    .values({ email: DEMO_VALIDATOR, emailNormalized: DEMO_VALIDATOR })
    .onConflictDoNothing();
  const [validator] = await tx
    .select({ id: user.id })
    .from(user)
    .where(eq(user.emailNormalized, DEMO_VALIDATOR));
  for (const [ruleType, rateBps] of [
    ['vat', 1000],
    ['duty', 500],
  ] as const) {
    const [created] = await tx
      .insert(tradeRule)
      .values({
        key: `demo-zz-${ruleType}`,
        countryCode: DEMO_COUNTRY,
        ruleType,
        scope: 'global',
      })
      .onConflictDoNothing()
      .returning({ id: tradeRule.id });
    if (!created) continue;
    await tx.insert(tradeRuleVersion).values({
      ...DEMO_SOURCE,
      tradeRuleId: created.id,
      versionNo: 1,
      validFrom: new Date('2000-01-01'),
      calculationMode: 'percentage',
      rateBps,
      certainty: 'validated',
      validatedBy: validator!.id,
      validatedAt: new Date(),
    });
  }
  // Tarifs inventés. FR en a un aussi : ses règles estimées mènent au devis.
  await tx
    .insert(shippingRate)
    .values(
      [DEMO_COUNTRY, 'FR'].map((country) => ({
        country,
        currency: 'EUR',
        incoterm: 'DAP',
        baseAmount: '40.00',
        perKgAmount: '1.50',
        minDays: 20,
        maxDays: 35,
      })),
    )
    .onConflictDoNothing();
}

const DEMO_FX: readonly [string, string][] = [
  ['XAF', '650'],
  ['XOF', '650'],
  ['USD', '1.1'],
  ['JPY', '160'],
  ['CNY', '8'],
];

async function seedDemoTrade(tx: Transaction): Promise<void> {
  await tx
    .insert(tradeCountry)
    .values([
      { code: 'FR', salesStatus: 'open' },
      { code: 'CM', salesStatus: 'quote_only' },
    ])
    .onConflictDoNothing();
  for (const demo of DEMO_RULES) {
    const [created] = await tx
      .insert(tradeRule)
      .values({
        key: demo.key,
        countryCode: demo.countryCode,
        ruleType: demo.ruleType,
        scope: 'global',
      })
      .onConflictDoNothing()
      .returning({ id: tradeRule.id });
    if (!created) continue;
    await tx.insert(tradeRuleVersion).values({
      ...DEMO_SOURCE,
      tradeRuleId: created.id,
      versionNo: 1,
      validFrom: new Date('2000-01-01'),
      calculationMode: demo.rateBps === null ? 'deferred_to_carrier' : 'percentage',
      rateBps: demo.rateBps,
      certainty: demo.certainty,
    });
  }
  const [rate] = await tx.select({ quote: fxRate.quote }).from(fxRate).limit(1);
  if (rate) return;
  const asOf = new Date();
  await tx.insert(fxRate).values(
    DEMO_FX.map(([quote, value]) => ({
      base: 'EUR',
      quote,
      rate: value,
      asOf,
      source: 'DONNÉE FICTIVE',
    })),
  );
}

/** `?host=` dans l'URL l'emporterait sur le nom d'hôte : tout paramètre est refusé. */
export function isLocalDatabaseUrl(value: string | undefined): boolean {
  if (value === undefined || !URL.canParse(value)) return false;
  const url = new URL(value);
  return ['localhost', '127.0.0.1'].includes(url.hostname) && url.search === '';
}

/** Posé par `docker exec` dans le conteneur local : un tunnel vers la production ne l'a pas. */
export async function hasLocalMarker(pool: ReturnType<typeof createPool>): Promise<boolean> {
  const { rows } = await pool.query<{ marker: string | null }>(
    `SELECT current_setting('fanours.local_database', true) AS marker`,
  );
  return rows[0]?.marker === 'on';
}

/**
 * Données fictives, publiées et vendables : APP_ENV local, adresses locales et
 * repère de base locale.
 */
export async function seedDemoCatalog(
  connectionString: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const urls = [connectionString, env['DATABASE_URL'], env['DATABASE_MIGRATION_URL']];
  if (env['APP_ENV'] !== 'local' || !urls.every(isLocalDatabaseUrl)) {
    throw new Error('Démonstration réservée à une base locale (APP_ENV=local, adresses locales).');
  }
  const pool = createPool(connectionString);
  try {
    if (!(await hasLocalMarker(pool))) {
      throw new Error('Démonstration refusée : repère de base locale absent (pnpm dev:local).');
    }
    await withTransaction(createDb(pool), async (tx) => {
      await seedDemoTrade(tx);
      await seedDemoOrderCountry(tx);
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
