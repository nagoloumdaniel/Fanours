// Lot C de la phase 4 : contenu, contact et support, espace client.
import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Page, type PlaywrightWorkerArgs } from '@playwright/test';
import { buyer, choose, click, field, signIn } from './shop-support';
import {
  PASSWORD,
  axe,
  expectStillOnHover,
  lastMail,
  newEmail,
  sql,
  staff,
  watchErrors,
} from './support';

test.describe.configure({ mode: 'serial' });
test.use({ actionTimeout: 30_000 });

const ORIGIN = 'http://localhost:3000';
const run = randomUUID().slice(0, 6);
let address = 0;
const headers = () => ({ 'x-forwarded-for': `10.90.0.${(address += 1)}` });

async function teamPage(
  browser: Browser,
  playwright: PlaywrightWorkerArgs['playwright'],
  role: string,
) {
  const operator = await staff(
    () =>
      playwright.request.newContext({
        baseURL: ORIGIN,
        extraHTTPHeaders: { origin: ORIGIN, ...headers() },
      }),
    role,
  );
  const context = await browser.newContext({
    baseURL: ORIGIN,
    extraHTTPHeaders: headers(),
    storageState: await operator.api.storageState(),
  });
  return context.newPage();
}

/** Accessibilité, aucun décalage au survol et aucun débordement à 360 px. */
async function check(page: Page, label: string) {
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

test('contenu : page publiée en trois langues, ancienne adresse redirigée', async ({
  browser,
  playwright,
}) => {
  test.setTimeout(240_000);
  const page = await teamPage(browser, playwright, 'marketing_manager');
  const errors = watchErrors(page);
  const slug = `guide-${run}`;

  await page.goto('/fr/admin/contenu');
  await field(page, 'Adresse \\(slug\\)').fill(slug);
  await click(page, 'Créer la page');
  await expect(field(page, 'Titre')).toBeVisible();
  for (const [language, title] of [
    ['fr-FR', 'Guide douane'],
    ['en', 'Customs guide'],
    ['zh-CN', '海关指南'],
  ] as const) {
    await choose(page, 'Langue rédigée', language);
    await field(page, 'Titre').fill(title);
    await field(page, 'Texte').fill(
      `## ${title}\n\n- [ok](/fr/catalogue)\n- [non](javascript:alert(1))\n\n<img src=x onerror=alert(1)>`,
    );
  }
  await click(page, 'Enregistrer la page');
  await click(page, 'Publier');
  await expect(page.getByRole('button', { name: 'Retirer de la publication' })).toBeVisible();
  await check(page, 'contenu');

  const visitor = await (await browser.newContext({ baseURL: ORIGIN })).newPage();
  const seen = watchErrors(visitor);
  await visitor.goto(`/fr/pages/${slug}`);
  await expect(visitor.getByRole('heading', { level: 1 })).toHaveText('Guide douane');
  await expect(visitor.getByRole('link', { name: 'ok', exact: true })).toBeVisible();
  // Ni balise injectée ni protocole exécutable.
  await expect(visitor.locator('img[src="x"], a[href^="javascript:"]')).toHaveCount(0);
  await check(visitor, 'page publique');

  await field(page, 'Adresse \\(slug\\)').last().fill(`${slug}-neuf`);
  await field(page, 'Adresse \\(slug\\)').first().fill(`${slug}-neuf`);
  await click(page, 'Changer l’adresse');
  await expect(page.getByText(`/fr/pages/${slug} → /fr/pages/${slug}-neuf`)).toBeVisible();
  // La liste des redirections du site est mise en cache quelques secondes.
  await expect
    .poll(
      async () => {
        await visitor.goto(`/fr/pages/${slug}`);
        return visitor.url();
      },
      { timeout: 40_000 },
    )
    .toBe(`${ORIGIN}/fr/pages/${slug}-neuf`);
  expect(errors).toEqual([]);
  expect(seen.filter((message) => !message.includes('404'))).toEqual([]);
});

test('contact : le message devient un ticket traité par le support', async ({
  browser,
  playwright,
}) => {
  test.setTimeout(240_000);
  const email = newEmail('visiteur');
  const visitor = await (
    await browser.newContext({ baseURL: ORIGIN, extraHTTPHeaders: headers() })
  ).newPage();
  const seen = watchErrors(visitor);
  await visitor.goto('/fr/contact');
  await click(visitor, 'Envoyer le message');
  await expect(visitor.getByText('Trois caractères au moins.').first()).toBeVisible();
  await field(visitor, 'Adresse e-mail').fill(email);
  await field(visitor, 'Objet').fill(`Question ${run}`);
  await field(visitor, 'Message').fill('Avez-vous des gobelets en gros ?');
  await click(visitor, 'Envoyer le message');
  await expect(visitor.getByText('Message reçu. Nous vous répondrons par e-mail.')).toBeVisible();
  await check(visitor, 'contact');
  expect(seen).toEqual([]);

  const page = await teamPage(browser, playwright, 'support_agent');
  const errors = watchErrors(page);
  await page.goto('/fr/admin/support');
  await click(page, `Ouvrir le ticket : Question ${run}`);
  await page.getByRole('checkbox', { name: 'Ticket à mon nom' }).check();
  await click(page, 'Enregistrer l’assignation');
  await expect(page.getByText('Assigné à vous').first()).toBeVisible();
  await choose(page, 'Réponse type', 'Accusé de réception');
  await expect(field(page, 'Votre réponse')).toHaveValue(/bien reçu/);
  await click(page, 'Envoyer la réponse');
  await expect(page.getByRole('listitem').filter({ hasText: 'Équipe' })).toContainText('bien reçu');
  await field(page, 'Votre réponse').fill('À suivre avec la logistique.');
  await page.getByRole('checkbox', { name: /Note interne/ }).check();
  await click(page, 'Ajouter la note');
  await expect(page.getByText('À suivre avec la logistique.')).toBeVisible();
  expect(
    sql(
      `SELECT count(*) FROM email_delivery WHERE to_email = '${email}' AND template_key = 'support_reply'`,
    ),
  ).toBe('1');
  await check(page, 'support');
  expect(errors).toEqual([]);
});

test('espace client : préférences, export, suppression et nouvelle adresse', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const email = newEmail('compte');
  const next = newEmail('nouvelle');
  const page = await (
    await browser.newContext({ baseURL: ORIGIN, extraHTTPHeaders: headers() })
  ).newPage();
  const errors = watchErrors(page);
  await buyer(page, email);
  await expect(page.getByText('Commandes en cours')).toBeVisible();
  await check(page, 'compte');

  await page.goto('/fr/account/preferences');
  await field(page, 'Nom affiché').fill('Camille Essai');
  await click(page, 'Enregistrer les préférences');
  await expect(page.getByText('Préférences enregistrées.')).toBeVisible();
  await check(page, 'préférences');

  await page.goto('/fr/account/data');
  await field(page, 'Mot de passe').fill(PASSWORD);
  const download = page.waitForEvent('download');
  await click(page, 'Télécharger mes données');
  expect((await download).suggestedFilename()).toBe('fanours-data.json');
  await click(page, 'Demander la suppression du compte');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Demander la suppression du compte' })
    .click();
  await expect(page.getByText('Demande enregistrée.')).toBeVisible();
  await check(page, 'données');

  await page.goto('/fr/account/security');
  await expect(page.getByText('Cette session')).toBeVisible();
  await check(page, 'sécurité');
  const change = page.getByRole('form', { name: 'Changer d’adresse' });
  await change.getByLabel(/^Adresse e-mail( \*)?$/).fill(next);
  await change.getByLabel(/^Mot de passe( \*)?$/).fill(PASSWORD);
  await click(page, 'Envoyer le lien de confirmation');
  await expect(page.getByText(/un lien y est envoyé/)).toBeVisible();
  const { link } = await lastMail(next, 'email_change');
  await page.goto(link);
  await field(page, 'Mot de passe').fill(PASSWORD);
  await click(page, 'Confirmer la nouvelle adresse');
  await expect(page).toHaveURL(/\/fr\/login$/);
  await field(page, 'Adresse e-mail').fill(next);
  await signIn(page, next);
  await expect(page).toHaveURL(/\/fr\/account$/);
  await expect(page.getByText(next)).toBeVisible();
  expect(errors).toEqual([]);
});
