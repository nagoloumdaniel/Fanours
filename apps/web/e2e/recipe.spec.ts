// Recette B2B de la phase 3 : neuf étapes d'un acheteur professionnel, les blocages douaniers
// et l'espace d'équipe. L'équipe agit dans l'interface ; seuls le devis et le code SH passent
// par l'API, qui n'ont pas encore d'écran.
import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { addMug, buyer, choose, click, field, fillAddress, payOrder, signIn } from './shop-support';
import {
  axe,
  expectStillOnHover,
  lastMail,
  newEmail,
  PASSWORD,
  sql,
  staff,
  state,
  totp,
  typeCode,
  watchErrors,
  type Staff,
} from './support';

test.describe.configure({ mode: 'serial' });
test.use({ actionTimeout: 30_000 });

const ORIGIN = 'http://localhost:3000';
let address = 0;
const headers = () => ({ 'x-forwarded-for': `10.60.0.${(address += 1)}` });

/** Page de l'équipe et ses erreurs de console. */
let admin: Page;
let second: Page;
let approver: Staff;
let newApi: () => Promise<APIRequestContext>;
const errors: string[][] = [];

async function open(
  browser: Browser,
  storageState?: Awaited<ReturnType<APIRequestContext['storageState']>>,
) {
  const context = await browser.newContext({
    baseURL: ORIGIN,
    extraHTTPHeaders: headers(),
    ...(storageState ? { storageState } : {}),
  });
  const page = await context.newPage();
  errors.push(watchErrors(page));
  return page;
}

/** Bouton puis confirmation dans la fenêtre. */
async function confirm(page: Page, label: string) {
  await click(page, label);
  const dialog = page.locator('[role$="dialog"]');
  await dialog.getByRole('button', { name: label, exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

const noOverflow = async (page: Page, label: string) => {
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 360, height: 740 });
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect.soft(width, label).toBeLessThanOrEqual(360);
  await page.setViewportSize(size);
};

test.beforeAll(async ({ browser, playwright }) => {
  test.setTimeout(240_000);
  newApi = () =>
    playwright.request.newContext({
      baseURL: ORIGIN,
      extraHTTPHeaders: { origin: ORIGIN, ...headers() },
    });

  // Le compte d'équipe suit la procédure du README : inscription, puis `admin:local`.
  const email = newEmail('operateur');
  admin = await open(browser);
  await buyer(admin, email);
  await click(admin, 'Se déconnecter');
  const output = execSync(
    `pnpm --silent admin:local ${email} compliance_manager order_manager logistics_operator`,
    {
      encoding: 'utf8',
      env: { ...process.env, APP_ENV: 'local', DATABASE_MIGRATION_URL: state().ownerUrl },
    },
  );
  const token = output.trim().split('\n').pop()!.trim();
  await expect(admin).toHaveURL(/\/fr\/login$/);
  await signIn(admin, email);
  await field(admin, 'Jeton d’exploitant').fill(token);
  await field(admin, 'Mot de passe').fill(PASSWORD);
  await click(admin, 'Continuer');
  const secret = (await admin.getByTestId('totp-secret').textContent())!;
  await click(admin, 'Compte ajouté, continuer');
  await typeCode(admin, totp(secret));
  await click(admin, 'Activer');
  await expect(admin.getByRole('heading', { name: 'Codes de récupération' })).toBeVisible({
    timeout: 30_000,
  });

  approver = await staff(newApi, 'compliance_manager');
  second = await open(browser, await approver.api.storageState());
});

test('parcours professionnel en neuf étapes, avec les refus d’expédition', async ({ browser }) => {
  test.setTimeout(300_000);
  const email = newEmail('societe');
  const company = `Société Recette ${randomUUID().slice(0, 6)}`;
  const page = await open(browser);
  let quoteId = '';
  let orderId = '';
  let ordered = 0;

  await test.step('1 et 2. compte créé et adresse vérifiée', async () => {
    await buyer(page, email);
  });

  await test.step('3. demande d’activation professionnelle avec justificatif', async () => {
    await page.goto('/fr/account/professionnel');
    await choose(page, 'Pays d’établissement', /^France/);
    await field(page, 'Raison sociale').fill(company);
    await field(page, 'Votre rôle dans l’entreprise').fill('Gérante');
    await field(page, 'Téléphone').fill('+33 1 00 00 00 00');
    await field(page, 'Adresse de facturation').fill('1 rue de l’Essai, 00000 Villedémo');
    await click(page, 'Envoyer le dossier');
    await expect(page.getByText('En cours d’examen')).toBeVisible();
    await choose(page, 'Type de justificatif', 'Registre du commerce');
    await page.locator('input[type="file"]').setInputFiles({
      name: 'registre.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from(`%PDF-1.4\n% ${company}\n`),
    });
    await expect(page.getByText('registre.pdf')).toBeVisible();
  });

  await test.step('4. approbation à deux dans l’espace d’équipe', async () => {
    await admin.goto('/fr/admin/clients');
    await admin.getByRole('link', { name: company }).click();
    await expect(admin.getByRole('heading', { level: 1, name: company })).toBeVisible();
    await field(admin, 'Note de revue').fill('Justificatif relu');
    await click(admin, 'Demander l’approbation');
    // La personne qui demande ne peut pas approuver.
    await expect(admin.getByText('Vous avez fait cette demande')).toBeVisible();
    await expect(admin.getByRole('button', { name: 'Approuver', exact: true })).toHaveCount(0);

    await second.goto(admin.url());
    await confirm(second, 'Approuver');
    await expect(second.getByText('Approuvée, à exécuter')).toBeVisible();
    await confirm(second, 'Appliquer la décision');
    await expect(second.getByText('Approuvé', { exact: true }).first()).toBeVisible();
  });

  await test.step('5. statut approuvé, paliers et quantité minimale', async () => {
    await page.goto('/fr/account/professionnel');
    await expect(page.getByText('Approuvé', { exact: true }).first()).toBeVisible();
    await page.goto('/fr/produits/demo-tasse');
    await expect(page.getByText('Prix par palier de quantité').first()).toBeVisible();
  });

  await test.step('6. devis demandé, chiffré à deux, accepté', async () => {
    await addMug(page);
    await page.goto('/fr/checkout');
    await fillAddress(page, /^France/);
    await click(page, 'Envoyer la demande');
    await expect(page.getByRole('heading', { name: 'Demande de devis envoyée' })).toBeVisible();
    await page.goto('/fr/devis');
    const href = await page.locator('a[href^="/fr/devis/"]').first().getAttribute('href');
    quoteId = href!.split('/').pop()!;

    const author = await staff(newApi, 'order_manager');
    const sender = await staff(newApi, 'order_manager');
    const asked = await author.get(`admin/quote-requests/${quoteId}`);
    const [line] = asked['requested'] as { variantId: string; quantity: number }[];
    ordered = line!.quantity;
    const revisions = `admin/quote-requests/${quoteId}/revisions`;
    const drafted = await author.post(revisions, {
      lines: [{ variantId: line!.variantId, quantity: ordered, unitAmountMinor: 200 }],
      shippingMinor: 5000,
      incoterm: 'DAP',
      paymentTerms: 'Paiement à la commande',
      minDays: 15,
      maxDays: 30,
      validUntil: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      reason: 'Première offre',
    });
    expect(drafted.status).toBe(201);
    expect((await sender.post(`${revisions}/1/send`)).status).toBe(200);
    await lastMail(email, 'quote_sent');
    await page.goto(`/fr/devis/${quoteId}`);
    await page.getByRole('checkbox', { name: /J’accepte cette offre/ }).check();
    await page.getByRole('checkbox', { name: /droits et taxes/ }).check();
    await click(page, 'Accepter l’offre et commander');
  });

  await test.step('7. le devis accepté devient une commande', async () => {
    await expect(page).toHaveURL(/\/fr\/commandes\/[0-9a-f-]{36}$/);
    orderId = page.url().split('/').pop()!;
  });

  await test.step('8. paiement d’essai', async () => {
    await payOrder(page, orderId);
  });

  await test.step('9a. suivi et documents vides avant l’expédition', async () => {
    await page.goto(`/fr/commandes/${orderId}`);
    await page.getByRole('link', { name: 'Suivre le colis' }).click();
    await expect(page.getByRole('heading', { name: 'Pas encore d’expédition' })).toBeVisible();
    await page.goto(`/fr/commandes/${orderId}/documents`);
    await expect(page.getByRole('heading', { name: 'Aucun document disponible' })).toBeVisible();
  });

  await test.step('expédition refusée tant que le dossier est incomplet ou faux', async () => {
    await admin.goto('/fr/admin/expeditions');
    await admin.goto(`/fr/admin/expeditions/${orderId}`);
    await confirm(admin, 'Confirmer la commande');
    const exporter = admin.getByRole('group', { name: 'Exportateur' });
    await exporter.getByLabel(/^Nom/).fill('Vendeur fictif');
    await exporter.getByLabel(/^Adresse/).fill('1 rue Fictive');
    await exporter.getByLabel(/^Pays/).fill('CN');
    const declarant = admin.getByRole('group', { name: 'Déclarant' });
    await declarant.getByLabel(/^Nom/).fill('Déclarant fictif');
    await declarant.getByLabel(/^Pays/).fill('FR');
    const parcel = admin.getByRole('group', { name: 'Colis 1' });
    const weight = parcel.getByLabel(/^Poids brut/);
    const quantity = parcel.getByLabel(/^Quantité de/);
    await weight.fill('50000');
    await parcel.getByLabel(/^Longueur/).fill('400');
    await parcel.getByLabel(/^Largeur/).fill('300');
    await parcel.getByLabel(/^Hauteur/).fill('300');
    const send = () => click(admin, 'Remettre au transporteur');

    await send();
    await expect(admin.getByText('Le code SH d’un produit n’est pas confirmé.')).toBeVisible();

    const reviewer = await staff(newApi, 'compliance_manager');
    const productId = sql(
      `SELECT v.product_id FROM order_line l JOIN product_variant v ON v.id = l.variant_id WHERE l.order_id = '${orderId}' LIMIT 1`,
    );
    const review = await approver.post('admin/hs-reviews', {
      productId,
      hsCode: '691110',
      sourceUrl: 'https://douane.example.test/avis',
    });
    expect(review.status).toBe(201);
    const decided = await reviewer.post(
      `admin/hs-reviews/${review.data['id'] as string}/decision`,
      {
        decision: 'confirm',
        note: 'Avis relu',
      },
    );
    expect(decided.status).toBe(200);

    await weight.fill('1');
    await send();
    await expect(admin.getByText('Le poids des colis est inférieur')).toBeVisible();

    await weight.fill('50000');
    await quantity.fill(String(ordered - 1));
    await send();
    await expect(admin.getByText('Les colis ne reprennent pas exactement')).toBeVisible();

    await quantity.fill(String(ordered));
    await send();
    await expect(admin.getByText('Étiquette créée').first()).toBeVisible();
  });

  await test.step('9b. suivi, documents et facture côté acheteur', async () => {
    await choose(admin, 'État transmis', 'Livré');
    await click(admin, 'Envoyer le fait');
    await expect(admin.getByText('Livré', { exact: true }).first()).toBeVisible();

    await page.goto(`/fr/commandes/${orderId}/suivi`);
    await expect(page.getByText('Envoi de démonstration')).toBeVisible();
    await expect(page.getByText('Livré', { exact: true }).first()).toBeVisible();
    await noOverflow(page, 'suivi');

    await page.goto(`/fr/commandes/${orderId}/documents`);
    const [packing] = await Promise.all([
      page.waitForEvent('download'),
      click(page, 'Télécharger le PDF : Liste de colisage'),
    ]);
    expect(packing.suggestedFilename()).toMatch(/\.pdf$/);
    await noOverflow(page, 'documents');

    await page.goto(`/fr/commandes/${orderId}`);
    const [invoice] = await Promise.all([
      page.waitForEvent('download'),
      page
        .getByRole('button', { name: /Télécharger le PDF/ })
        .first()
        .click(),
    ]);
    expect(invoice.suggestedFilename()).toMatch(/\.pdf$/);
  });

  await test.step('retour et litige depuis la commande livrée', async () => {
    await page.goto(`/fr/commandes/${orderId}/retours`);
    await click(page, 'Envoyer la demande de retour');
    await expect(page.getByText('Indiquez au moins une quantité valide')).toBeVisible();
    await page.getByLabel(/^Quantité à retourner/).fill('1');
    await field(page, 'Motif du retour').fill('Une tasse fêlée');
    await click(page, 'Envoyer la demande de retour');
    await expect(page.getByText('Demandé', { exact: true })).toBeVisible();
    await choose(page, 'Sujet', 'Article abîmé');
    await field(page, 'Votre message').fill('La tasse est arrivée fêlée.');
    await click(page, 'Ouvrir le litige');
    await expect(page.getByText('Ouvert', { exact: true })).toBeVisible();
    await noOverflow(page, 'retours');
    expect.soft(await axe(page, 'retours')).toEqual([]);
  });
});

test('une règle expirée alerte la conformité sans être appliquée', async () => {
  test.setTimeout(200_000);
  const key = `br-essai-${randomUUID().slice(0, 6)}`;
  await admin.goto('/fr/admin/douane/regles');
  await choose(admin, 'Pays', /^Brésil/);
  await click(admin, 'Nouvelle règle');
  await field(admin, 'Clé de la règle').fill(key);
  await choose(admin, 'Type', 'Droits de douane');
  await choose(admin, 'Mode de calcul', 'Pourcentage');
  await field(admin, 'Taux en points de base').fill('100');
  await field(admin, 'Début de validité').fill('2020-01-01');
  await admin.getByRole('combobox', { name: /^Niveau de certitude/ }).click();
  await admin.getByRole('option').first().click();
  await field(admin, 'Adresse de la source').fill('https://example.invalid/essai');
  await field(admin, 'Autorité').fill('Essai');
  await field(admin, 'Titre du texte').fill('Règle fictive');
  await field(admin, 'Date de consultation').fill('2026-01-01');
  await click(admin, 'Demander le changement');
  await expect(admin.getByText('Vous avez fait cette demande')).toBeVisible();

  await second.goto('/fr/admin/douane/regles');
  await confirm(second, 'Approuver');
  await expect(second.getByText('Approuvée, à exécuter')).toBeVisible();
  await confirm(second, 'Appliquer la décision');
  await expect(second.getByText('Aucune demande à deux en attente.')).toBeVisible();

  sql(
    `UPDATE trade_rule_version SET valid_to = now() - interval '1 day' WHERE trade_rule_id = (SELECT id FROM trade_rule WHERE key = '${key}')`,
  );
  const variantId = sql(`SELECT id FROM product_variant WHERE sku = 'DEMO-TASSE-STD'`);
  const api = await newApi();
  const response = await api.get(
    `/api/v1/products/demo-tasse/import-estimate?country=BR&variantId=${variantId}&quantity=48`,
  );
  const { data } = (await response.json()) as {
    data: { totalMinor: number | null; reasons: string[] };
  };
  expect(response.status(), await response.text()).toBe(200);
  expect(data.totalMinor).toBeNull();
  expect(data.reasons).toContain('rule_expired');

  await admin.goto('/fr/admin/douane/alertes');
  const row = admin.getByRole('row').filter({ hasText: key });
  await expect(row).toContainText('Règle expirée');
  await row.getByRole('button', { name: 'Prendre en charge' }).click();
  await admin
    .locator('[role$="dialog"]')
    .getByRole('button', { name: 'Prendre en charge' })
    .click();
  await expect(row).toContainText('En cours');
});

test('espace d’équipe : fermé aux autres, ni indexé ni gardé, lisible sur mobile', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const visitor = await open(browser);
  await visitor.goto('/fr/admin');
  await expect(visitor).toHaveURL(/\/fr\/login/);
  await buyer(visitor, newEmail('curieux'));
  for (const path of ['', '/expeditions', '/douane/regles', '/douane/alertes', '/clients']) {
    const response = await visitor.goto(`/fr/admin${path}`);
    await expect(visitor.getByRole('heading', { name: 'Accès réservé à l’équipe' })).toBeVisible();
    expect(response!.headers()['x-robots-tag']).toContain('noindex');
    expect(response!.headers()['cache-control']).toContain('no-store');
  }

  const problems: string[] = [];
  for (const path of ['', '/expeditions', '/douane/regles', '/douane/alertes', '/clients']) {
    await admin.goto(`/fr/admin${path}`);
    await admin.waitForLoadState('networkidle');
    await expect(admin.getByRole('heading', { level: 1 })).toHaveCount(1);
    for (const theme of ['light', 'dark']) {
      await admin.evaluate(
        (mode) => document.documentElement.setAttribute('data-theme', mode),
        theme,
      );
      problems.push(...(await axe(admin, `admin${path} ${theme}`)));
    }
    await noOverflow(admin, `admin${path}`);
    await expectStillOnHover(admin, `admin${path}`);
  }
  expect.soft(problems).toEqual([]);
  expect.soft(errors.flat()).toEqual([]);
});
