// Recette de la phase 4 : les onze cas d'administration, les exports, la non-régression des accès
// et les deux tableaux de bord sur toutes les tailles. Passe en dernier : elle publie un produit.
import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { buyer, click, fillAddress, payOrder, signIn } from './shop-support';
import { axe, newEmail, sql, staff, totp, typeCode, watchErrors, type Staff } from './support';

test.describe.configure({ mode: 'serial' });
test.use({ actionTimeout: 30_000 });

const ORIGIN = 'http://localhost:3000';
const run = randomUUID().slice(0, 6).toUpperCase();
const SKU = `REC-${run}`;
const slug = SKU.toLowerCase();
let address = 0;
const headers = () => ({ 'x-forwarded-for': `10.90.0.${(address += 1)}` });

type Role =
  | 'catalog'
  | 'catalogBis'
  | 'orders'
  | 'logistics'
  | 'compliance'
  | 'complianceBis'
  | 'finance'
  | 'financeBis'
  | 'marketing'
  | 'analyst';
const ROLES: Record<Role, string> = {
  catalog: 'catalog_manager',
  catalogBis: 'catalog_manager',
  orders: 'order_manager',
  logistics: 'logistics_operator',
  compliance: 'compliance_manager',
  complianceBis: 'compliance_manager',
  finance: 'finance_manager',
  financeBis: 'finance_manager',
  marketing: 'marketing_manager',
  analyst: 'analyst_readonly',
};
const team = {} as Record<Role, Staff>;
let newApi: () => Promise<APIRequestContext>;
let productId = '';
let variantId = '';
let orderId = '';
let shopper: Page;

/** Les réponses 5xx et les erreurs de console font échouer le cas qui les produit. */
const problems: string[] = [];
function watch(page: Page) {
  const errors = watchErrors(page);
  page.on('response', (response) => {
    if (response.status() >= 500) problems.push(`${response.status()} ${response.url()}`);
  });
  page.on('requestfailed', (request) => {
    // Une navigation annule les requêtes en cours : ce n'est pas une panne.
    if (request.failure()?.errorText !== 'net::ERR_ABORTED') problems.push(request.url());
  });
  return errors;
}

async function open(browser: Browser, who?: Staff) {
  const context = await browser.newContext({
    baseURL: ORIGIN,
    extraHTTPHeaders: headers(),
    ...(who ? { storageState: await who.api.storageState() } : {}),
  });
  const page = await context.newPage();
  const errors = watch(page);
  return { page, errors, context };
}

/** Code HTTP d'une lecture faite avec la session de ce compte. */
const statusOf = async (who: Staff, path: string) =>
  (await who.api.get(`/api/v1/${path}`)).status();

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(600_000);
  newApi = () =>
    playwright.request.newContext({
      baseURL: ORIGIN,
      extraHTTPHeaders: { origin: ORIGIN, ...headers() },
    });
  for (const [name, role] of Object.entries(ROLES)) {
    team[name as Role] = await staff(newApi, role);
  }
});

test.afterEach(() => {
  expect(problems.splice(0)).toEqual([]);
});

test('1. connexion d’un membre de l’équipe avec second facteur', async ({ browser }) => {
  const { page, errors, context } = await open(browser);
  await page.goto('/fr/login');
  await signIn(page, team.orders.email);
  await expect(page).toHaveURL(/\/fr\/mfa$/);
  // Code du pas suivant : celui de l'enrôlement est déjà consommé.
  await typeCode(page, totp(team.orders.secret, 1));
  await click(page, 'Vérifier');
  await expect(page).toHaveURL(/\/fr\/account$/);
  await page.goto('/fr/admin/commandes');
  await expect(page.getByRole('heading', { level: 1, name: 'Commandes' })).toBeVisible();
  expect(errors).toEqual([]);
  await context.close();
});

test('2. un rôle trop faible est refusé, sans contenu', async ({ browser }) => {
  expect(await statusOf(team.marketing, 'admin/audit-log')).toBe(403);
  const { page, errors, context } = await open(browser, team.marketing);
  await page.goto('/fr/admin/journal');
  await expect(page.getByRole('heading', { name: 'Accès réservé à l’équipe' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Vérifier la chaîne' })).toHaveCount(0);
  expect(errors).toEqual([]);
  await context.close();
});

test('3. produit créé et traduit en trois langues', async () => {
  const made = await team.catalog.post('admin/products', {
    sku: SKU,
    salesModes: ['retail', 'wholesale'],
    moq: 6,
    orderMultiple: 6,
    originCountry: 'CN',
    netWeightG: 100,
    grossWeightG: 120,
    lengthMm: 100,
    widthMm: 80,
    heightMm: 40,
  });
  expect(made.status).toBe(201);
  productId = made.data['id'] as string;
  for (const locale of ['fr-FR', 'en', 'zh-CN']) {
    const saved = await team.catalog.send(
      'PUT',
      `admin/products/${productId}/translations/${locale}`,
      {
        name: `Bol de recette ${run}`,
        slug,
        shortDesc: 'Article fictif',
      },
    );
    expect(saved).toBe(200);
  }
  const variant = await team.catalog.post(`admin/products/${productId}/variants`, {
    sku: `${SKU}-A`,
  });
  variantId = variant.data['id'] as string;
  // Sans prix, la fiche ne se publie pas : c'est le cas suivant qui les donne.
  const early = await team.catalog.post(`admin/products/${productId}/status`, {
    status: 'published',
  });
  expect(early.status).toBe(409);
});

test('4. prix et quantité : deux personnes, une trace, puis publication', async () => {
  for (const channel of ['retail', 'wholesale']) {
    const asked = await team.catalog.post('admin/price-changes', {
      action: 'replace_tiers',
      productId,
      variantId: null,
      channel,
      currency: 'EUR',
      tiers: [{ minQty: channel === 'retail' ? 1 : 6, maxQty: null, unitAmountMinor: 300 }],
    });
    expect(asked.status).toBe(201);
    const url = `admin/price-changes/${asked.data['id'] as string}`;
    expect((await team.catalog.post(`${url}/execute`)).status).toBe(409);
    expect((await team.catalog.post(`${url}/approve`)).status).toBe(403);
    expect((await team.catalogBis.post(`${url}/approve`)).status).toBe(201);
    expect((await team.catalog.post(`${url}/execute`)).status).toBe(201);
    expect(
      sql(`SELECT count(*) FROM audit_log WHERE object_id = '${asked.data['id'] as string}'`),
    ).not.toBe('0');
  }
  // La quantité minimale passe aussi à deux.
  expect(await team.catalog.send('PATCH', `admin/products/${productId}`, { moq: 12 })).toBe(409);
  const published = await team.catalog.post(`admin/products/${productId}/status`, {
    status: 'published',
  });
  expect(published.status).toBeLessThan(300);
  for (const locale of ['fr-FR', 'en', 'zh-CN']) {
    const found = await (await newApi()).get(`/api/v1/products/${slug}?locale=${locale}`);
    expect(found.status(), locale).toBe(200);
  }
});

test('4 bis. minimum en attente à l’écran, marketing sans montants', async ({ browser }) => {
  const editor = await open(browser, team.catalog);
  await editor.page.goto(`/fr/admin/catalogue/${productId}`);
  const minimum = editor.page.getByLabel('Quantité minimale (grossiste)');
  await minimum.fill('12');
  await editor.page.getByRole('button', { name: 'Enregistrer la fiche' }).click();
  await expect(
    editor.page.getByText('Un changement de minimum ou de canal attend une seconde personne.'),
  ).toBeVisible();
  // La fiche garde la valeur en vigueur.
  await expect(minimum).toHaveValue('6');
  await expect(editor.page.getByText('Quantité minimale (grossiste) : 12')).toBeVisible();
  await editor.context.close();

  const marketing = await open(browser, team.marketing);
  await marketing.page.goto('/fr/admin/analytics');
  await expect(marketing.page.getByTestId('kpi-orders_created')).toBeVisible();
  await expect(marketing.page.locator('figcaption')).toHaveText(['Commandes créées par jour']);
  await expect(marketing.page.getByTestId('kpi-gross_revenue')).toHaveCount(0);
  await expect(
    marketing.page.getByText(/Montants par jour|^Chiffre d’affaires (brut|net)$/),
  ).toHaveCount(0);
  await marketing.context.close();
});

test('5. un stock sous le seuil est signalé', async () => {
  const warehouse = await team.logistics.post('admin/warehouses', {
    code: `R-${run}`,
    name: 'Entrepôt de recette',
    country: 'CN',
  });
  expect(warehouse.status).toBe(201);
  const moved = await team.logistics.post('admin/stock/adjustments', {
    variantId,
    warehouseId: warehouse.data['id'],
    delta: 60,
    reason: 'réception',
    idempotencyKey: randomUUID(),
  });
  expect(moved.status).toBeLessThan(300);
  const level = async () =>
    (
      (await team.logistics.get(`admin/stock/levels?q=${SKU}`)) as unknown as {
        items: { id: string; low: boolean; available: number }[];
      }
    ).items[0]!;
  const before = await level();
  expect(before.low).toBe(false);
  expect(
    await team.logistics.send('PUT', `admin/stock/items/${before.id}/thresholds`, {
      safetyStock: 2,
      reorderPoint: 100,
    }),
  ).toBe(200);
  expect((await level()).low).toBe(true);
});

/** Ce que la logistique envoie au transporteur, à partir de la commande. */
async function parcel() {
  const view = (await team.logistics.get(`admin/orders/${orderId}/shipment`)) as unknown as {
    lines: { orderLineId: string; quantity: number }[];
  };
  return {
    exporter: { name: 'Vendeur fictif', address: '1 rue Fictive', country: 'CN' },
    declarant: { name: 'Déclarant fictif', country: 'FR' },
    packages: [
      {
        weightG: 50_000,
        lengthMm: 400,
        widthMm: 300,
        heightMm: 300,
        items: view.lines.map((l) => ({ orderLineId: l.orderLineId, quantity: l.quantity })),
      },
    ],
  };
}
const orderStatus = () => sql(`SELECT status FROM orders WHERE id = '${orderId}'`);

test('6. sans donnée douanière, l’expédition est refusée', async ({ browser }) => {
  test.setTimeout(300_000);
  ({ page: shopper } = await open(browser));
  await buyer(shopper, newEmail('recette'));
  await shopper.goto(`/fr/produits/${slug}`);
  await click(shopper, 'Ajouter au panier');
  await expect(shopper.getByText('Ajouté au panier.')).toBeVisible();
  await shopper.goto('/fr/checkout');
  await fillAddress(shopper, /Pays fictif/);
  await expect(shopper.getByText('DAP ·')).toBeVisible();
  await shopper.getByRole('checkbox', { name: /droits et taxes/ }).check();
  await shopper.getByRole('checkbox', { name: 'J’accepte les conditions de vente.' }).check();
  await click(shopper, 'Enregistrer la commande');
  await shopper.getByRole('link', { name: 'Voir la commande' }).click();
  await expect(shopper).toHaveURL(/\/fr\/commandes\/[0-9a-f-]{36}$/);
  orderId = shopper.url().split('/').pop()!;
  await payOrder(shopper, orderId);

  expect((await team.orders.post(`admin/orders/${orderId}/confirm`)).status).toBe(200);
  const refused = await team.logistics.post(`admin/orders/${orderId}/shipment`, await parcel());
  expect(refused.status).toBe(409);
  expect(orderStatus()).toBe('confirmed');
  expect(sql(`SELECT count(*) FROM shipment WHERE order_id = '${orderId}'`)).toBe('0');
});

test('7. commande traitée puis expédiée une fois le code SH confirmé', async () => {
  const review = await team.compliance.post('admin/hs-reviews', {
    productId,
    hsCode: '691110',
    sourceUrl: 'https://douane.example.test/avis',
  });
  expect(review.status).toBe(201);
  const decided = await team.complianceBis.post(
    `admin/hs-reviews/${review.data['id'] as string}/decision`,
    { decision: 'confirm', note: 'Avis relu' },
  );
  expect(decided.status).toBe(200);
  const sent = await team.logistics.post(`admin/orders/${orderId}/shipment`, await parcel());
  expect(sent.status).toBeLessThan(300);
  expect(orderStatus()).toBe('shipped');
  expect(sql(`SELECT count(*) FROM audit_log WHERE object_id = '${orderId}'`)).not.toBe('0');
});

test('8. une règle mise à jour garde son historique, et son expiration alerte', async () => {
  const key = `ci-recette-${run.toLowerCase()}`;
  const version = (rateBps: number, year = 2020) => ({
    validFrom: `${year}-01-01T00:00:00.000Z`,
    calculationMode: 'percentage',
    rateBps,
    certainty: 'validated',
    sourceUrl: 'https://example.invalid/essai',
    sourceAuthority: 'Essai',
    sourceTitle: 'Règle fictive',
    sourceConsultedAt: '2026-01-01',
  });
  const apply = async (change: unknown) => {
    const asked = await team.compliance.post('admin/compliance/changes', change);
    expect(asked.status).toBe(201);
    const url = `admin/compliance/changes/${asked.data['id'] as string}`;
    expect((await team.complianceBis.post(`${url}/approve`)).status).toBe(201);
    expect((await team.compliance.post(`${url}/execute`)).status).toBe(201);
  };
  await apply({
    action: 'create_rule',
    key,
    countryCode: 'CI',
    ruleType: 'duty',
    scope: 'global',
    version: version(100),
  });
  const ruleId = sql(`SELECT id FROM trade_rule WHERE key = '${key}'`);
  await apply({ action: 'add_version', ruleId, expectedVersion: 1, version: version(200, 2021) });
  expect(sql(`SELECT count(*) FROM trade_rule_version WHERE trade_rule_id = '${ruleId}'`)).toBe(
    '2',
  );

  sql(
    `UPDATE trade_rule_version SET valid_to = now() - interval '1 day' WHERE trade_rule_id = '${ruleId}' AND valid_to IS NULL`,
  );
  const estimate = await (
    await newApi()
  ).get(`/api/v1/products/${slug}/import-estimate?country=CI&variantId=${variantId}&quantity=6`);
  expect(((await estimate.json()) as { data: { totalMinor: null } }).data.totalMinor).toBeNull();
  const alerts = await team.compliance.get('admin/compliance/alerts');
  expect(JSON.stringify(alerts)).toContain(key);
});

test('9. l’export financier est réservé, et demande deux personnes', async () => {
  const period = { from: '2026-01-01', to: '2026-12-31' };
  expect((await team.analyst.post('admin/finance/exports', period)).status).toBe(403);
  const asked = await team.finance.post('admin/finance/exports', period);
  expect(asked.status).toBe(201);
  const url = `admin/finance/exports/${asked.data['id'] as string}`;
  expect((await team.finance.post(`${url}/execute`)).status).toBe(409);
  expect((await team.finance.post(`${url}/approve`)).status).toBe(403);
  expect((await team.financeBis.post(`${url}/approve`)).status).toBeLessThan(300);
  const file = await team.finance.post(`${url}/execute`);
  expect(file.status).toBeLessThan(300);
  expect(file.data['csv']).toBeTruthy();
  // Une approbation donne un seul fichier.
  expect((await team.finance.post(`${url}/execute`)).status).toBe(409);
});

test('10. l’action financière est au journal, et la chaîne est intacte', async () => {
  const found = (await team.compliance.get('admin/audit-log?limit=100')) as unknown as {
    entries: { action: string; objectId: string; correlationId: string | null }[];
  };
  const money = found.entries.filter((entry) => /export|approval/.test(entry.action));
  expect(money.length).toBeGreaterThan(0);
  expect(money.every((entry) => entry.correlationId)).toBe(true);
  expect(await team.compliance.get('admin/audit-log/verify')).toMatchObject({ brokenAtId: null });
});

test('11. le menu suit le rôle, une adresse non déclarée n’existe pas', async ({ browser }) => {
  const { page, errors, context } = await open(browser, team.marketing);
  await page.goto('/fr/admin');
  await expect(page.locator('a[href="/fr/admin/contenu"]').first()).toBeVisible();
  await expect(page.locator('a[href="/fr/admin/finance"]')).toHaveCount(0);
  await expect(page.locator('a[href="/fr/admin/journal"]')).toHaveCount(0);
  expect(await statusOf(team.marketing, 'admin/nimporte-quoi')).toBe(404);
  expect(errors).toEqual([]);
  await context.close();
});

test('accès : sans session, sans second facteur, ou sur la commande d’autrui', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const guest = await newApi();
  const reads = [
    ['admin/orders', 'finance', 'marketing'],
    ['admin/audit-log', 'compliance', 'orders'],
    ['admin/analytics/overview?from=2026-12-01&to=2026-12-26', 'analyst', 'logistics'],
    ['admin/finance/summary?from=2026-01-01&to=2026-12-31', 'finance', 'orders'],
    ['admin/business-accounts', 'compliance', 'catalog'],
    ['admin/stock/levels', 'logistics', 'marketing'],
    ['admin/catalog/export', 'catalog', 'analyst'],
  ] as const;
  for (const [path, allowed, refused] of reads) {
    expect.soft(await statusOf(team[allowed], path), `${allowed} ${path}`).toBe(200);
    expect.soft(await statusOf(team[refused], path), `${refused} ${path}`).toBe(403);
    expect.soft((await guest.get(`/api/v1/${path}`)).status(), path).toBe(401);
  }

  const { page, context } = await open(browser);
  await buyer(page, newEmail('voisin'));
  const other = await page.request.get(`/api/v1/orders/${orderId}`);
  expect(other.status()).toBe(404);
  expect((await page.request.get('/api/v1/admin/orders')).status()).toBe(403);
  await context.close();
});

test('exports : catalogue, commandes et journal selon le rôle', async () => {
  const catalog = await team.catalog.get('admin/catalog/export');
  expect(catalog['csv']).toContain(SKU);
  const orders = await team.orders.post('admin/orders/export', { ids: [orderId] });
  expect(orders.status).toBe(200);
  expect(orders.data['csv']).not.toContain('token');
  expect((await team.marketing.post('admin/audit-log/export')).status).toBe(403);
  expect((await team.compliance.post('admin/audit-log/export')).status).toBe(200);
});

test('tableaux de bord : trois langues, deux thèmes, huit largeurs', async ({ browser }) => {
  test.setTimeout(600_000);
  const widths = [360, 390, 430, 768, 1024, 1280, 1440, 1920];
  const views = [
    { page: shopper, paths: ['account'] },
    { page: (await open(browser, team.finance)).page, paths: ['admin', 'admin/analytics'] },
  ];
  const found: string[] = [];
  for (const { page, paths } of views) {
    for (const locale of ['fr', 'en', 'zh-cn']) {
      for (const path of paths) {
        await page.goto(`/${locale}/${path}`);
        await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
        await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
        for (const theme of ['light', 'dark']) {
          await page.evaluate(
            (mode) => document.documentElement.setAttribute('data-theme', mode),
            theme,
          );
          await page.setViewportSize({ width: 1280, height: 800 });
          found.push(...(await axe(page, `${locale}/${path} ${theme}`)));
          for (const width of widths) {
            await page.setViewportSize({ width, height: 800 });
            const scroll = await page.evaluate(() => document.documentElement.scrollWidth);
            if (scroll > width) found.push(`${locale}/${path} ${theme} ${width} : ${scroll}`);
          }
        }
      }
    }
  }
  expect(found).toEqual([]);
});

test('une donnée sans source s’affiche « indisponible », jamais zéro', async ({ browser }) => {
  const { page, context } = await open(browser, team.finance);
  await page.goto('/fr/admin/analytics');
  const margin = page.getByTestId('kpi-gross_margin');
  await expect(margin).toContainText(/indisponible/i);
  await expect(margin).not.toContainText(/\b0\b/);
  await context.close();
});
