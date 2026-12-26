// Phase 4, second lot : clients, finance, logistique, journal et les écrans d'équipe restants.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { choose, click, field } from './shop-support';
import { axe, expectStillOnHover, newEmail, sql, staff, watchErrors, type Staff } from './support';

test.describe.configure({ mode: 'serial' });
test.use({ actionTimeout: 30_000 });

const ORIGIN = 'http://localhost:3000';
const run = randomUUID().slice(0, 6).toUpperCase();
const buyer = newEmail('acheteur');
let page: Page;
let errors: string[];
let second: Staff;

test.beforeAll(async ({ browser, playwright }) => {
  test.setTimeout(300_000);
  let address = 0;
  const create = () =>
    playwright.request.newContext({
      baseURL: ORIGIN,
      extraHTTPHeaders: { origin: ORIGIN, 'x-forwarded-for': `10.80.0.${(address += 1)}` },
    });
  const boss = await staff(create, 'super_admin');
  second = await staff(create, 'finance_manager');

  sql(
    `INSERT INTO "user" (email, email_normalized, locale) VALUES ('${buyer}', '${buyer}', 'fr-FR')`,
  );
  const orderId = sql(
    `INSERT INTO orders (number, user_id, status, currency, total_amount, idempotency_key,
       incoterm, sales_mode, destination_country, snapshot, paid_at)
     SELECT 'FO-OPS-${run}', id, 'paid', 'EUR', 42, '${randomUUID()}', 'DAP', 'wholesale',
       'FR', '{}', now() FROM "user" WHERE email_normalized = '${buyer}' RETURNING id`,
  ).split('\n')[0]!;
  // Un paiement que le prestataire n'a jamais annoncé : un écart à traiter.
  sql(
    `INSERT INTO payment (order_id, provider, provider_payment_id, method, currency, amount,
       status, idempotency_key, paid_at)
     VALUES ('${orderId}', 'sandbox', 'ops-${run}', 'card', 'EUR', 42, 'succeeded',
       '${randomUUID()}', now())`,
  );

  const context = await browser.newContext({
    baseURL: ORIGIN,
    extraHTTPHeaders: { 'x-forwarded-for': '10.80.1.1' },
    storageState: await boss.api.storageState(),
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

test('finance : écart traité, export approuvé par une seconde personne', async () => {
  test.setTimeout(300_000);
  await page.goto('/fr/admin/finance');
  await click(page, 'Lancer le rapprochement');
  const gap = page.getByRole('listitem').filter({ hasText: `ops-${run}` });
  await expect(gap.getByText('Absent chez le prestataire')).toBeVisible();
  await gap.getByRole('combobox', { name: /^Décision/ }).click();
  await page.getByRole('option', { name: 'Accepter l’écart' }).click();
  await gap.getByLabel(/^Note/).fill('Paiement saisi à la main pour essai');
  await gap.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(gap.getByText('À approuver', { exact: true })).toBeVisible();
  // Une seconde personne approuve : celle qui propose ne le peut pas.
  await expect(gap.getByRole('button', { name: `Approuver ops-${run}` })).toHaveCount(0);
  const found = (await second.get('admin/finance/reconciliations/lines')) as unknown as {
    lines: { id: string; reference: string; history: { id: number }[] }[];
  };
  const line = found.lines.find((entry) => entry.reference === `ops-${run}`)!;
  const noteId = line.history.at(-1)!.id;
  const approved = await second.post(`admin/finance/reconciliations/lines/${line.id}/approve`, {
    noteId,
  });
  expect(approved.status).toBe(200);
  await page.reload();
  await expect(gap.getByText('Accepté', { exact: true })).toBeVisible();
  await expect(gap.getByText(/Paiement saisi/).first()).toBeVisible();

  await click(page, 'Demander l’export');
  await expect(page.getByText('En attente d’une seconde personne').first()).toBeVisible();
  await check('finance');
  const [request] = (await second.get('admin/finance/exports')) as unknown as { id: string }[];
  await second.post(`admin/finance/exports/${request!.id}/approve`);
  await page.reload();
  const download = page.waitForEvent('download');
  await click(page, 'Télécharger le fichier');
  await page.getByRole('dialog').getByRole('button', { name: 'Télécharger le fichier' }).click();
  expect((await download).suggestedFilename()).toBe('finance.csv');
});

test('clients, journal et logistique', async () => {
  test.setTimeout(300_000);
  await page.goto('/fr/admin/acheteurs');
  await field(page, 'E-mail, société ou identifiant').fill(buyer);
  await check('clients');
  await page.getByRole('link', { name: buyer }).click();
  await expect(page.getByRole('link', { name: `FO-OPS-${run}` })).toBeVisible();
  await check('fiche client');
  await click(page, 'Fermer les sessions');
  await page.getByRole('dialog').getByRole('button', { name: 'Fermer les sessions' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.goto('/fr/admin/journal');
  await field(page, 'Début de l’action').fill('customer.');
  await expect(page.getByText('customer.security_reset')).toBeVisible();
  await click(page, 'Vérifier la chaîne');
  await expect(page.getByText(/^Chaîne intègre/)).toBeVisible();
  const download = page.waitForEvent('download');
  await click(page, 'Exporter en CSV');
  expect((await download).suggestedFilename()).toBe('journal.csv');
  await check('journal');

  await page.goto('/fr/admin/logistique');
  await expect(page.getByRole('link', { name: `FO-OPS-${run}` })).toBeVisible();
  await check('logistique');
});

test('promotions, pays, devis, retours et codes SH, en trois langues', async () => {
  test.setTimeout(300_000);
  await page.goto('/fr/admin/promotions');
  await field(page, 'Code').fill(`OPS${run}`);
  await field(page, 'Valeur de la remise').fill('10');
  await click(page, 'Demander la validation');
  await expect(page.getByText(`OPS${run}`)).toBeVisible();
  await check('promotions');

  await page.goto('/fr/admin/pays');
  await choose(page, 'Pays à configurer', /^Cameroun/);
  await click(page, 'Demander le changement');
  await expect(page.getByText('Enregistré.')).toBeVisible();
  await check('pays');

  for (const [path, title] of [
    ['/fr/admin/devis', 'Devis'],
    ['/fr/admin/retours', 'Retours et litiges'],
    ['/fr/admin/sh', 'Codes SH'],
    ['/en/admin/finance', 'Finance'],
    ['/en/admin/acheteurs', 'Customers'],
    ['/zh-cn/admin/journal', '审计日志'],
    ['/zh-cn/admin/logistique', '物流'],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
    await check(path);
  }
  expect(errors).toEqual([]);
});
