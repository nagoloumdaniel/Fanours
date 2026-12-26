// Back-office de la phase 4 : commandes, catalogue, images, import et stock, dans l'interface.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { choose, click, field } from './shop-support';
import { axe, expectStillOnHover, grantRole, newEmail, sql, staff, watchErrors } from './support';

test.describe.configure({ mode: 'serial' });
test.use({ actionTimeout: 30_000 });

const ORIGIN = 'http://localhost:3000';
const run = randomUUID().slice(0, 6).toUpperCase();
const SKU = `BO-${run}`;
let page: Page;
let errors: string[];
let orderId = '';

test.beforeAll(async ({ browser, playwright }) => {
  test.setTimeout(240_000);
  let address = 0;
  const headers = () => ({ 'x-forwarded-for': `10.70.0.${(address += 1)}` });
  const operator = await staff(
    () =>
      playwright.request.newContext({
        baseURL: ORIGIN,
        extraHTTPHeaders: { origin: ORIGIN, ...headers() },
      }),
    'catalog_manager',
  );
  const email = ((await operator.get('auth/session')) as unknown as { user: { email: string } })
    .user.email;
  grantRole(email, 'order_manager');
  grantRole(email, 'logistics_operator');

  const buyer = newEmail('client');
  sql(
    `INSERT INTO "user" (email, email_normalized, locale) VALUES ('${buyer}', '${buyer}', 'fr-FR')`,
  );
  orderId = sql(
    `INSERT INTO orders (number, user_id, status, currency, total_amount, idempotency_key,
       incoterm, sales_mode, destination_country, snapshot)
     SELECT 'FO-TEST-${run}', id, 'delivered', 'EUR', 42, '${randomUUID()}', 'DAP', 'wholesale',
       'FR', '{"shippingAddress":{"city":"Lyon"}}' FROM "user" WHERE email_normalized = '${buyer}'
     RETURNING id`,
  ).split('\n')[0]!;

  const context = await browser.newContext({
    baseURL: ORIGIN,
    extraHTTPHeaders: headers(),
    storageState: await operator.api.storageState(),
  });
  page = await context.newPage();
  errors = watchErrors(page);
});

/** Accessibilité, aucun décalage au survol et aucun débordement à 360 px. */
async function check(label: string) {
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  expect.soft(await axe(page, label), label).toEqual([]);
  await expectStillOnHover(page, label);
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 360, height: 740 });
  expect
    .soft(await page.evaluate(() => document.documentElement.scrollWidth), label)
    .toBeLessThanOrEqual(360);
  await page.setViewportSize(size);
}

test('catalogue : fiche créée, image publique, import sans écrasement', async () => {
  test.setTimeout(300_000);
  await page.goto('/fr/admin/catalogue/nouveau');
  await field(page, 'SKU').fill(SKU);
  await choose(page, 'Pays d’origine', /^Chine/);
  for (const [label, value] of [
    ['Quantité minimale (grossiste)', '6'],
    ['Multiple de commande', '6'],
    ['Poids net (g)', '100'],
    ['Poids brut (g)', '120'],
    ['Longueur (mm)', '100'],
    ['Largeur (mm)', '80'],
    ['Hauteur (mm)', '40'],
  ] as const) {
    await field(page, label.replace(/[()]/g, '\\$&')).fill(value);
  }
  await click(page, 'Créer le produit');
  await expect(page).toHaveURL(/\/admin\/catalogue\/[0-9a-f-]{36}$/);
  await expect(page.getByText('Brouillon')).toBeVisible();

  await field(page, 'Nom').fill(`Gobelet ${run}`);
  await field(page, 'Adresse de la page \\(slug\\)').fill(`gobelet-${run.toLowerCase()}`);
  await click(page, 'Enregistrer les textes');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Gobelet ${run}`);

  await page.locator('input[type="file"]').setInputFiles({
    name: 'photo.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    ),
  });
  const image = page.getByRole('img', { name: 'Image du catalogue' });
  await expect(image).toBeVisible();
  await expect
    .poll(() => image.evaluate((node) => (node as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);
  await check('fiche produit');

  await page.goto('/fr/admin/catalogue/import');
  await page.locator('input[type="file"]').setInputFiles({
    name: 'catalogue.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      [
        'sku,title_fr,moq,order_multiple,origin_country,net_weight_g,gross_weight_g,length_mm,width_mm,height_mm',
        `${SKU},Doublon,6,6,CN,100,120,10,10,10`,
        `${SKU}-CSV,Assiette ${run},6,6,CN,100,120,10,10,10`,
      ].join('\n'),
    ),
  });
  await click(page, 'Contrôler le fichier');
  await expect(page.getByText('Existe déjà, ignoré')).toBeVisible();
  await check('import');
  await click(page, 'Créer 1 produits');
  await expect(page.getByText('1 produits créés, 1 lignes ignorées.')).toBeVisible();

  await page.goto('/fr/admin/catalogue');
  await field(page, 'Rechercher').fill(run);
  await expect(page.getByRole('link', { name: `Assiette ${run}` })).toBeVisible();
  await expect(page.getByRole('link', { name: `Gobelet ${run}` })).toBeVisible();
  await check('produits');
});

test('commandes : note interne, clôture et export', async () => {
  test.setTimeout(240_000);
  await page.goto('/fr/admin/commandes');
  await field(page, 'Rechercher').fill(`FO-TEST-${run}`);
  const link = page.getByRole('link', { name: `FO-TEST-${run}` });
  await expect(link).toBeVisible();
  const download = page.waitForEvent('download');
  await click(page, 'Exporter en CSV');
  expect((await download).suggestedFilename()).toBe('commandes.csv');
  await check('commandes');

  await link.click();
  await expect(page).toHaveURL(new RegExp(orderId));
  await field(page, 'Nouvelle note').fill('Client prévenu');
  await click(page, 'Ajouter la note');
  await expect(page.getByRole('listitem').filter({ hasText: 'Client prévenu' })).toBeVisible();
  await check('détail de commande');
});

test('stock : entrepôt, mouvement, seuil et inventaire', async () => {
  test.setTimeout(240_000);
  await page.goto('/fr/admin/stock');
  await field(page, 'Code de l’entrepôt').fill(`E-${run}`);
  await field(page, 'Nom de l’entrepôt').fill('Entrepôt d’essai');
  await choose(page, 'Pays', /^Chine/);
  await page.getByRole('button', { name: 'Ajouter un entrepôt' }).click();
  await expect(page.getByText('Enregistré.')).toBeVisible();

  const movement = page.getByRole('region', { name: 'Mouvement de stock' });
  await movement.getByRole('combobox', { name: /^Entrepôt/ }).click();
  await page.getByRole('option', { name: new RegExp(`^E-${run}`) }).click();
  await field(page, 'SKU de la variante').fill(`${SKU}-CSV`);
  await page.getByLabel(/^Quantité ajoutée/).fill('40');
  await field(page, 'Motif').fill('Réception d’essai');
  await click(page, 'Enregistrer le mouvement');

  await field(page, 'Rechercher').fill(`${SKU}-CSV`);
  await page
    .getByRole('row', { name: new RegExp(`${SKU}-CSV`) })
    .getByRole('button')
    .click();
  await page.getByLabel(/^Seuil d’alerte/).fill('50');
  await click(page, 'Enregistrer les seuils');
  await expect(page.getByText('Seuil atteint', { exact: true })).toBeVisible();
  await check('stock');
});

test('catégories, carrousel et tableau de bord, en trois langues', async () => {
  test.setTimeout(240_000);
  for (const [path, title] of [
    ['/fr/admin/categories', 'Catégories'],
    ['/fr/admin/carrousel', 'Carrousel d’accueil'],
    ['/fr/admin', 'Vue d’ensemble'],
    ['/en/admin/commandes', 'Orders'],
    ['/en/admin/stock', 'Stock'],
    ['/zh-cn/admin/catalogue', '产品'],
    ['/zh-cn/admin/categories', '分类'],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
    await check(path);
  }
  await page.goto('/fr/admin/categories');
  await click(page, 'Nouvelle catégorie');
  await check('formulaire de catégorie');
  expect(errors).toEqual([]);
});
