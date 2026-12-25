import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import {
  expectNoScroll,
  grantRole,
  lastMail,
  newEmail,
  operatorToken,
  PASSWORD,
  totp,
  typeCode,
  watchErrors,
} from './support';

let nextAddress = 0;
let errors: string[] = [];

test.beforeEach(async ({ page, context }) => {
  // Une adresse par test : les limites de débit ne se cumulent pas.
  await context.setExtraHTTPHeaders({ 'x-forwarded-for': `10.20.0.${(nextAddress += 1)}` });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  errors = watchErrors(page);
});

test.afterEach(() => expect(errors).toEqual([]));

const click = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

async function register(page: Page, email: string) {
  await page.goto('/fr/register');
  await field(page, 'Adresse e-mail').fill(email);
  await field(page, 'Nouveau mot de passe').fill(PASSWORD);
  await click(page, 'Créer mon compte');
  await expect(page.getByRole('heading', { name: 'Vérifiez votre boîte e-mail' })).toBeVisible();
}

async function verifyByLink(page: Page, email: string) {
  const { link } = await lastMail(email, 'email_verification');
  await page.goto(link);
  await expect(page).toHaveURL(/\/fr\/verify-email$/);
  await field(page, 'Mot de passe').fill(PASSWORD);
  await click(page, 'Confirmer mon adresse');
  await expect(page.getByRole('heading', { name: 'Adresse confirmée' })).toBeVisible();
}

async function signIn(page: Page, email: string, password = PASSWORD) {
  await page.goto('/fr/login');
  await field(page, 'Adresse e-mail').fill(email);
  await field(page, 'Mot de passe').fill(password);
  await click(page, 'Se connecter');
}

async function signOut(page: Page) {
  await click(page, 'Se déconnecter');
  await expect(page).toHaveURL(/\/fr\/login$/);
}

/** Depuis l'écran du mot de passe jusqu'aux codes de récupération. */
async function enroll(page: Page, check: boolean) {
  await click(page, 'Continuer');
  await expect(page.getByRole('img', { name: 'QR code à scanner' })).toBeVisible();
  if (check) await expectNoScroll(page, 'mfa/setup qr');
  const secret = (await page.getByTestId('totp-secret').textContent())!;
  await click(page, 'Copier la clé');
  await expect(page.getByRole('button', { name: 'Copié' })).toBeVisible();
  await click(page, 'Compte ajouté, continuer');
  if (check) await expectNoScroll(page, 'mfa/setup code');
  await typeCode(page, totp(secret));
  await click(page, 'Activer');
  // Dix codes de récupération sont hachés avec Argon2 : plusieurs secondes sur un poste chargé.
  await expect(page.getByRole('heading', { name: 'Codes de récupération' })).toBeVisible({
    timeout: 30_000,
  });
  if (check) await expectNoScroll(page, 'mfa/setup codes');

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    click(page, 'Télécharger (.txt)'),
  ]);
  const codes = readFileSync(await download.path(), 'utf8').match(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/gm)!;
  expect(codes).toHaveLength(10);
  return { secret, codes };
}

test('inscription, confirmation, MFA, code de récupération et réinitialisation', async ({
  page,
}) => {
  const email = newEmail('client');
  await register(page, email);
  await verifyByLink(page, email);

  await signIn(page, email, 'mauvais mot de passe');
  await expect(page.getByRole('alert').filter({ hasText: 'incorrect' })).toBeVisible();
  await expectNoScroll(page, 'login avec erreur');

  await signIn(page, email);
  await expect(page).toHaveURL(/\/fr\/account$/);
  await expect(page.getByText(email)).toBeVisible();
  const session = (await page.context().cookies()).find((cookie) => cookie.name === 'fanours_sid');
  expect(session).toMatchObject({ httpOnly: true, sameSite: 'Lax' });

  await page.getByRole('link', { name: 'Activer' }).click();
  await field(page, 'Mot de passe').fill(PASSWORD);
  await expectNoScroll(page, 'mfa/setup mot de passe');
  const { secret, codes } = await enroll(page, true);
  await click(page, 'J’ai enregistré mes codes');
  await expect(page.getByText('Activée', { exact: true })).toBeVisible();
  await signOut(page);

  await signIn(page, email);
  await expect(page).toHaveURL(/\/fr\/mfa$/);
  await expect(page.getByRole('group')).toBeVisible();
  await expectNoScroll(page, 'mfa');
  // Code du pas suivant : celui de l'enrôlement est déjà consommé.
  await typeCode(page, totp(secret, 1));
  await click(page, 'Vérifier');
  await expect(page).toHaveURL(/\/fr\/account$/);
  await signOut(page);

  await signIn(page, email);
  await expect(page).toHaveURL(/\/fr\/mfa$/);
  await click(page, 'Utiliser un code de récupération');
  await field(page, 'Code de récupération').fill(codes[0]);
  await expectNoScroll(page, 'mfa récupération');
  await click(page, 'Récupérer l’accès');
  await expect(page).toHaveURL(/\/fr\/account$/);
  await signOut(page);

  await page.goto('/fr/forgot-password');
  await field(page, 'Adresse e-mail').fill(email);
  await click(page, 'Envoyer le lien');
  await expect(page.getByText('Si un compte existe pour cette adresse')).toBeVisible();
  await expectNoScroll(page, 'forgot envoyé');

  const { link } = await lastMail(email, 'password_reset');
  await page.goto(link);
  await expect(page).toHaveURL(/\/fr\/reset-password$/);
  const next = 'un autre mot de passe';
  await field(page, 'Nouveau mot de passe').fill(next);
  await field(page, 'Confirmation du mot de passe').fill(next);
  await expectNoScroll(page, 'reset');
  await click(page, 'Enregistrer le mot de passe');
  await expect(page.getByRole('heading', { name: 'Mot de passe modifié' })).toBeVisible();

  // Le lien ne sert qu'une fois.
  await page.goto(link);
  await field(page, 'Nouveau mot de passe').fill(next);
  await field(page, 'Confirmation du mot de passe').fill(next);
  await click(page, 'Enregistrer le mot de passe');
  await expect(page.getByRole('heading', { name: 'Lien non valide' })).toBeVisible();

  await signIn(page, email, next);
  // La réinitialisation ne retire pas le second facteur.
  await expect(page).toHaveURL(/\/fr\/mfa$/);
});

test('confirmation par le code à 6 chiffres', async ({ page }) => {
  const email = newEmail('code');
  await register(page, email);
  const { code } = await lastMail(email, 'email_verification');
  await page.goto('/fr/verify-email');
  await field(page, 'Adresse e-mail').fill(email);
  await typeCode(page, code);
  await field(page, 'Mot de passe').fill(PASSWORD);
  await expectNoScroll(page, 'verify par code');
  await click(page, 'Confirmer mon adresse');
  await expect(page.getByRole('heading', { name: 'Adresse confirmée' })).toBeVisible();
});

test('un compte à rôle exige le jeton de l’exploitant', async ({ page }) => {
  const email = newEmail('operateur');
  await register(page, email);
  await verifyByLink(page, email);
  grantRole(email, 'compliance_manager');

  await signIn(page, email);
  await expect(page).toHaveURL(/\/fr\/mfa\/setup$/);
  await field(page, 'Mot de passe').fill(PASSWORD);
  await field(page, 'Jeton d’exploitant').fill('jeton-invente-par-un-intrus-0000');
  await expectNoScroll(page, 'mfa/setup avec jeton');
  await click(page, 'Continuer');
  await expect(page.getByText('Jeton d’exploitant non valide ou expiré.')).toBeVisible();

  await field(page, 'Jeton d’exploitant').fill(operatorToken(email));
  await enroll(page, false);
  await click(page, 'J’ai enregistré mes codes');
  await expect(page).toHaveURL(/\/fr\/account$/);
});
