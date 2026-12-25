import { expect, type Page } from '@playwright/test';
import { lastMail, PASSWORD } from './support';

export const click = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true }).click();
export const field = (page: Page, name: string) =>
  page.getByLabel(new RegExp(`^${name}( \\*)?$`)).first();

export async function choose(page: Page, label: string, option: string | RegExp) {
  await page.getByRole('combobox', { name: new RegExp(`^${label}`) }).click();
  await page.getByRole('option', { name: option }).click();
}

export async function account(page: Page, email: string) {
  await page.goto('/fr/register');
  await field(page, 'Adresse e-mail').fill(email);
  await field(page, 'Nouveau mot de passe').fill(PASSWORD);
  await click(page, 'Créer mon compte');
  const { link } = await lastMail(email, 'email_verification');
  await page.goto(link);
  await field(page, 'Mot de passe').fill(PASSWORD);
  await click(page, 'Confirmer mon adresse');
  await expect(page.getByRole('heading', { name: 'Adresse confirmée' })).toBeVisible();
}

export async function signIn(page: Page, email: string) {
  await field(page, 'Adresse e-mail').fill(email);
  await field(page, 'Mot de passe').fill(PASSWORD);
  await click(page, 'Se connecter');
}

/** Compte neuf, adresse confirmée, connecté. */
export async function buyer(page: Page, email: string) {
  await account(page, email);
  await page.goto('/fr/login');
  await signIn(page, email);
  await expect(page).toHaveURL(/\/fr\/account$/);
}

export async function addMug(page: Page) {
  await page.goto('/fr/produits/demo-tasse');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Tasse en grès');
  const add = page.getByRole('button', { name: 'Ajouter au panier' });
  await expect(add).toBeEnabled();
  await add.click();
  await expect(page.getByText('Ajouté au panier.')).toBeVisible();
}

export async function fillAddress(page: Page, country: string | RegExp) {
  await choose(page, 'Pays', country);
  await field(page, 'Destinataire').fill('Acheteur Fictif');
  await field(page, 'Adresse').fill('1 rue de l’Essai');
  await field(page, 'Ville').fill('Villedémo');
  await field(page, 'Téléphone').fill('+237 600 00 00 00');
}

/** Panier puis commande impayée, au pays fictif. Rend l'identifiant de la commande. */
export async function placeOrder(page: Page): Promise<string> {
  await addMug(page);
  await page.goto('/fr/checkout');
  await fillAddress(page, /Pays fictif/);
  await expect(page.getByText('DAP ·')).toBeVisible();
  await page.getByRole('checkbox', { name: 'Je paierai les droits et taxes à l’arrivée.' }).check();
  await page.getByRole('checkbox', { name: 'J’accepte les conditions de vente.' }).check();
  await click(page, 'Enregistrer la commande');
  await page.getByRole('link', { name: 'Voir la commande' }).click();
  await expect(page).toHaveURL(/\/fr\/commandes\/[0-9a-f-]{36}$/);
  return page.url().split('/').pop()!;
}

export async function payOrder(page: Page, orderId: string) {
  await page.goto(`/fr/commandes/${orderId}`);
  await click(page, 'Payer');
  await click(page, 'Simuler un paiement accepté');
  await expect(page.getByRole('heading', { name: 'Paiement confirmé' })).toBeVisible();
}
