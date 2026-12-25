import { expect, test, type Page } from '@playwright/test';
import { account, addMug, choose, click, field, fillAddress, signIn } from './shop-support';
import { newEmail, watchErrors } from './support';

let nextAddress = 0;
let errors: string[] = [];

test.beforeEach(async ({ context, page }) => {
  // Une adresse par test : les limites de débit ne se cumulent pas.
  await context.setExtraHTTPHeaders({ 'x-forwarded-for': `10.30.0.${(nextAddress += 1)}` });
  errors = watchErrors(page);
});

test.afterEach(() => expect(errors).toEqual([]));

async function expectNoOverflow(page: Page, path: string) {
  await page.setViewportSize({ width: 360, height: 740 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect.soft(overflow, `${path} à 360`).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1280, height: 720 });
}

test('parcourir, chercher, ajouter au panier puis commander', async ({ page }) => {
  await page.goto('/fr');
  await expect(page.getByRole('heading', { name: 'Catégories' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Produits mis en avant' })).toBeVisible();

  await page.goto('/fr/catalogue');
  await expect(page.getByRole('status').filter({ hasText: '6 résultats' })).toBeVisible();
  await field(page, 'Rechercher un produit').fill('tasse');
  await expect(page.getByRole('status').filter({ hasText: '1 résultat' })).toBeVisible();
  await expect(page).toHaveURL(/q=tasse/);
  await expectNoOverflow(page, 'catalogue');
  await choose(page, 'Catégorie', /Cuisine/);
  await expect(page).toHaveURL(/category=demo-cuisine/);
  await page.getByRole('link', { name: 'Tasse en grès (démo)' }).click();
  await expect(page).toHaveURL(/\/fr\/produits\/demo-tasse$/);

  const data = JSON.parse(
    (await page.locator('script[type="application/ld+json"]').textContent())!,
  ) as { '@type': string; offers?: { eligibleQuantity: { minValue: number } } }[];
  expect(data[0]!['@type']).toBe('Product');
  expect(data[0]!.offers!.eligibleQuantity.minValue).toBe(24);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    /\/fr\/produits\/demo-tasse$/,
  );
  await addMug(page);
  await expectNoOverflow(page, 'produit');

  await page.getByRole('link', { name: 'Voir le panier' }).click();
  // La fiche produit a aussi un champ « Quantité » : attendre le panier avant de saisir.
  await expect(page).toHaveURL(/\/fr\/panier$/);
  const saved = page.waitForResponse((response) => response.request().method() === 'PATCH');
  await field(page, 'Quantité').fill('30');
  await saved;
  await expect(page.getByRole('link', { name: 'Passer à la commande' })).toBeVisible();
  await expect(field(page, 'Quantité')).toHaveValue('30');
  await page.reload();
  await expect(field(page, 'Quantité')).toHaveValue('30');
  await expectNoOverflow(page, 'panier');

  // Visiteur : le panier est gardé, la commande demande un compte.
  await page.getByRole('link', { name: 'Passer à la commande' }).click();
  await expect(page.getByRole('heading', { name: 'Connectez-vous pour commander' })).toBeVisible();
  const email = newEmail('achat');
  await account(page, email);
  await page.goto('/fr/login?next=checkout');
  await signIn(page, email);
  await expect(page).toHaveURL(/\/fr\/checkout$/);
  await expect(page.getByText('30 × Tasse en grès (démo)')).toBeVisible();

  await fillAddress(page, /Pays fictif/);
  await page.getByRole('checkbox', { name: 'Enregistrer cette adresse de livraison' }).check();
  await expect(page.getByText('DAP ·')).toBeVisible();
  await click(page, 'Enregistrer la commande');
  await expect(page.getByText('Ce champ est obligatoire.').first()).toBeVisible();
  await page.getByRole('checkbox', { name: 'Je paierai les droits et taxes à l’arrivée.' }).check();
  await page.getByRole('checkbox', { name: 'J’accepte les conditions de vente.' }).check();
  await expectNoOverflow(page, 'checkout');
  await click(page, 'Enregistrer la commande');

  await expect(page.getByRole('heading', { name: 'Commande enregistrée' })).toBeVisible();
  await expectNoOverflow(page, 'confirmation');
  await page.getByRole('link', { name: 'Voir la commande' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/FO-\d{4}-\d{6}/);
  await expect(page.getByText('En attente de paiement')).toBeVisible();
  await expect(page.getByRole('button', { name: /payer/i })).toHaveCount(1);
  await expectNoOverflow(page, 'commande');

  await page.goto('/fr/commandes');
  await expect(page.getByRole('link', { name: /^FO-/ })).toHaveCount(1);
  await page.goto('/fr/panier');
  await expect(page.getByRole('heading', { name: 'Votre panier est vide' })).toBeVisible();

  await page.goto('/fr/account/adresses');
  await expect(page.getByText('1 rue de l’Essai')).toBeVisible();
  await click(page, 'Supprimer l’adresse');
  await page.getByRole('dialog').getByRole('button', { name: 'Supprimer l’adresse' }).click();
  await expect(page.getByRole('heading', { name: 'Aucune adresse' })).toBeVisible();
});

test('pays sans règle validée : devis, jamais de total ferme', async ({ page }) => {
  const email = newEmail('devis');
  await account(page, email);
  await page.goto('/fr/login');
  await signIn(page, email);
  await expect(page).toHaveURL(/\/fr\/account$/);
  await addMug(page);
  await page.goto('/fr/checkout');
  await fillAddress(page, 'France');
  await expect(page.getByText('Sur devis')).toBeVisible();
  await expect(page.getByText('Total à payer à Fanours')).toHaveCount(0);
  await click(page, 'Envoyer la demande');
  await expect(page.getByRole('heading', { name: 'Demande de devis envoyée' })).toBeVisible();
  await page.goto('/fr/commandes');
  await expect(page.getByRole('heading', { name: /^DV-/ })).toBeVisible();
});

test('pages de la boutique dans les trois langues, sans débordement', async ({ page }) => {
  for (const locale of ['fr', 'en', 'zh-cn']) {
    for (const path of ['', 'catalogue', 'produits/demo-tasse', 'panier']) {
      const response = await page.goto(`/${locale}/${path}`);
      expect(response?.status(), `${locale}/${path}`).toBe(200);
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
      await page.waitForLoadState('networkidle');
      await expectNoOverflow(page, `${locale}/${path}`);
    }
  }
  expect((await page.goto('/fr/produits/inconnu'))?.status()).toBe(404);
});

test('payer au bac à sable : refus, relance, reçu et notification', async ({ page }) => {
  const email = newEmail('paiement');
  await account(page, email);
  await page.goto('/fr/login');
  await signIn(page, email);
  await expect(page).toHaveURL(/\/fr\/account$/);
  await addMug(page);
  await page.goto('/fr/checkout');
  await fillAddress(page, /Pays fictif/);
  await expect(page.getByText('DAP ·')).toBeVisible();
  await page.getByRole('checkbox', { name: 'Je paierai les droits et taxes à l’arrivée.' }).check();
  await page.getByRole('checkbox', { name: 'J’accepte les conditions de vente.' }).check();
  await click(page, 'Enregistrer la commande');
  await page.getByRole('link', { name: 'Voir la commande' }).click();

  await click(page, 'Payer');
  await expect(page.getByRole('note')).toContainText('Bac à sable');
  await expectNoOverflow(page, 'paiement');
  await click(page, 'Simuler un refus');
  await expect(page.getByRole('heading', { name: 'Paiement non abouti' })).toBeVisible();
  await click(page, 'Réessayer le paiement');
  await click(page, 'Payer');
  await click(page, 'Simuler un paiement accepté');
  await expect(page.getByRole('heading', { name: 'Paiement confirmé' })).toBeVisible();
  await expectNoOverflow(page, 'résultat');

  await page.goto('/fr/factures');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /^Télécharger le PDF RC-/ }).click();
  expect((await download).suggestedFilename()).toMatch(/^RC-\d{4}-\d{6}\.pdf$/);
  await expectNoOverflow(page, 'factures');

  await page.goto('/fr/notifications');
  await expect(page.getByRole('heading', { name: 'Paiement reçu' })).toBeVisible();
  await click(page, 'Tout marquer comme lu');
  await expect(page.getByRole('status').filter({ hasText: /non lue/ })).toContainText('0');
  await expectNoOverflow(page, 'notifications');
});
