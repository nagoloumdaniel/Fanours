// Recette phase 2 : paiement, annulation, remboursement à deux personnes.
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { addMug, buyer, click, fillAddress, payOrder, placeOrder } from './shop-support';
import {
  grantRole,
  lastMail,
  newEmail,
  operatorToken,
  PASSWORD,
  totp,
  watchErrors,
} from './support';

let nextAddress = 0;
let errors: string[] = [];

test.beforeEach(async ({ context, page }) => {
  await context.setExtraHTTPHeaders({ 'x-forwarded-for': `10.40.0.${(nextAddress += 1)}` });
  errors = watchErrors(page);
});

test.afterEach(() => expect(errors).toEqual([]));

test('annuler une commande impayée, en deux temps', async ({ page }) => {
  await buyer(page, newEmail('annule'));
  const orderId = await placeOrder(page);

  await click(page, 'Annuler la commande');
  await click(page, 'Confirmer l’annulation');
  await expect(page.getByText('Annulée', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Payer', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Annuler la commande' })).toHaveCount(0);

  await page.goto('/fr/notifications');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.goto(`/fr/commandes/${orderId}`);
  await expect(page.getByText('Annulée', { exact: true })).toBeVisible();
});

test('retour sans payer, double clic, confirmation en attente, session expirée', async ({
  page,
  context,
}) => {
  await buyer(page, newEmail('cas'));
  const orderId = await placeOrder(page);
  const total = (await page.locator('dl > div:last-child dd').first().textContent())!;

  // La page de résultat ne déclare jamais « payé » d'elle-même.
  await page.goto(`/fr/commandes/${orderId}/paiement`);
  await expect(page.getByRole('heading', { name: 'Paiement en attente' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Paiement confirmé' })).toHaveCount(0);

  // Double clic : une seule tentative, la même page.
  const opened: string[] = [];
  page.on('response', (response) => {
    if (response.request().method() === 'POST' && response.url().endsWith('/payment')) {
      opened.push(response.url());
    }
  });
  await page.getByRole('button', { name: 'Payer', exact: true }).dblclick();
  await expect(page).toHaveURL(/\/fr\/paiement\/[0-9a-f-]{36}$/);
  expect(opened).toHaveLength(1);
  const sandbox = page.url();
  // Le montant demandé est celui de la commande, calculé par le serveur.
  const asked = (await page.locator('dd').first().textContent())!;
  expect(asked).toBe(total);

  await click(page, 'Simuler un paiement en cours');
  await expect(
    page.getByRole('heading', { name: 'Paiement en cours de confirmation' }),
  ).toBeVisible();

  await page.goto(sandbox);
  await click(page, 'Simuler un paiement accepté');
  await expect(page.getByRole('heading', { name: 'Paiement confirmé' })).toBeVisible();

  // Une tentative terminée ne se rejoue pas.
  await page.goto(sandbox);
  await expect(page.getByText('Cet essai de paiement est déjà terminé.')).toBeVisible();

  await context.clearCookies();
  await page.goto(`/fr/commandes/${orderId}`);
  await expect(page).toHaveURL(/\/fr\/login/);
});

test('le stock retenu par un compte est limité, avec un message clair', async ({ page }) => {
  await buyer(page, newEmail('plafond'));
  for (let turn = 0; turn < 3; turn += 1) await placeOrder(page);

  await addMug(page);
  await page.goto('/fr/checkout');
  await fillAddress(page, /Pays fictif/);
  await expect(page.getByText('DAP ·')).toBeVisible();
  await page.getByRole('checkbox', { name: 'Je paierai les droits et taxes à l’arrivée.' }).check();
  await page.getByRole('checkbox', { name: 'J’accepte les conditions de vente.' }).check();
  await click(page, 'Enregistrer la commande');
  await expect(
    page.getByRole('alert').filter({ hasText: 'commandes en attente de paiement' }),
  ).toBeVisible();
});

interface Staff {
  readonly api: APIRequestContext;
  post(path: string, body?: unknown): Promise<{ status: number; data: Record<string, unknown> }>;
}

/** Compte finance avec second facteur, comme le fait l'exploitant. */
async function finance(
  create: () => Promise<APIRequestContext>,
  role = 'finance_manager',
): Promise<Staff> {
  const api = await create();
  const email = newEmail('finance');
  let csrf = '';
  const post = async (path: string, body: unknown = {}) => {
    const response = await api.post(`/api/v1/${path}`, {
      data: body as object,
      headers: csrf ? { 'x-csrf-token': csrf } : {},
    });
    const payload = (await response.json()) as { data?: Record<string, unknown> };
    const data = payload.data ?? {};
    if (typeof data['csrfToken'] === 'string') csrf = data['csrfToken'];
    return { status: response.status(), data };
  };
  await post('auth/signup', { email, password: PASSWORD, locale: 'fr-FR' });
  const { link } = await lastMail(email, 'email_verification');
  const token = link.split('#token=')[1];
  expect((await post('auth/verify-email', { token, password: PASSWORD })).status).toBe(200);
  grantRole(email, role);
  const session = await post('auth/signin', { email, password: PASSWORD });
  expect(session.data['state']).toBe('mfa_enrollment_required');
  const enrolled = await post('mfa/enroll', {
    password: PASSWORD,
    enrollmentToken: operatorToken(email),
  });
  const confirmed = await post('mfa/enroll/confirm', {
    code: totp(enrolled.data['secret'] as string),
  });
  expect(confirmed.status).toBe(200);
  return { api, post };
}

const creditNote = async (page: Page) => {
  await page.goto('/fr/factures');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /^Télécharger le PDF AV-/ }).click();
  expect((await download).suggestedFilename()).toMatch(/^AV-\d{4}-\d{6}\.pdf$/);
};

test('remboursement : une personne demande, une autre approuve', async ({ page, playwright }) => {
  const email = newEmail('rembourse');
  await buyer(page, email);
  const orderId = await placeOrder(page);
  await payOrder(page, orderId);

  let next = 0;
  const create = () =>
    playwright.request.newContext({
      baseURL: 'http://localhost:3000',
      extraHTTPHeaders: {
        origin: 'http://localhost:3000',
        'x-forwarded-for': `10.41.0.${(next += 1)}`,
      },
    });
  const first = await finance(create);
  const second = await finance(create);

  const asked = await first.post(`admin/orders/${orderId}/refunds`, {
    amountMinor: 100,
    reason: 'Essai de recette',
  });
  expect(asked.status).toBeLessThan(300);
  const approval = `admin/refunds/approvals/${asked.data['id'] as string}`;
  expect((await first.post(`${approval}/approve`)).status).toBe(403);
  expect((await first.post(`${approval}/execute`)).status).toBe(409);
  expect((await second.post(`${approval}/approve`)).status).toBe(200);
  expect((await first.post(`${approval}/execute`)).status).toBe(200);
  expect((await first.post(`${approval}/execute`)).status).toBe(409);

  await page.goto(`/fr/commandes/${orderId}`);
  await expect(page.getByText('Partiellement remboursée')).toBeVisible();
  await creditNote(page);
  await page.goto('/fr/notifications');
  await expect(page.getByRole('heading', { name: /rembours/i }).first()).toBeVisible();
  await first.api.dispose();
  await second.api.dispose();
});
