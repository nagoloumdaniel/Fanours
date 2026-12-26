// Recette phase 3 : dossier professionnel, devis rédigé et envoyé à deux, commande, paiement.
import { expect, test } from '@playwright/test';
import { addMug, buyer, choose, click, field, fillAddress, payOrder } from './shop-support';
import { expectStillOnHover, lastMail, newEmail, staff, watchErrors } from './support';

test('de la demande de devis au paiement', async ({ page, context, playwright }) => {
  await context.setExtraHTTPHeaders({ 'x-forwarded-for': '10.50.0.1' });
  const errors = watchErrors(page);
  const email = newEmail('pro');
  await buyer(page, email);

  await page.goto('/fr/account/professionnel');
  await choose(page, 'Pays d’établissement', /^France/);
  await field(page, 'Raison sociale').fill('Société Fictive');
  await field(page, 'Votre rôle dans l’entreprise').fill('Gérante');
  await field(page, 'Téléphone').fill('+33 1 00 00 00 00');
  await field(page, 'Adresse de facturation').fill('1 rue de l’Essai, 00000 Villedémo');
  await click(page, 'Envoyer le dossier');
  await expect(page.getByText('En cours d’examen')).toBeVisible();
  await choose(page, 'Type de justificatif', 'Registre du commerce');
  await page.locator('input[type="file"]').setInputFiles({
    name: 'registre.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\n% fictif\n'),
  });
  await expect(page.getByText('registre.pdf')).toBeVisible();

  await addMug(page);
  await page.goto('/fr/checkout');
  await fillAddress(page, /^France/);
  await click(page, 'Envoyer la demande');
  await expect(page.getByRole('heading', { name: 'Demande de devis envoyée' })).toBeVisible();

  let next = 0;
  const create = () =>
    playwright.request.newContext({
      baseURL: 'http://localhost:3000',
      extraHTTPHeaders: {
        origin: 'http://localhost:3000',
        'x-forwarded-for': `10.51.0.${(next += 1)}`,
      },
    });
  const author = await staff(create, 'order_manager');
  const sender = await staff(create, 'order_manager');
  const all = (await author.get('admin/quote-requests')) as unknown as { id: string }[];
  const id = all[0]!.id;
  const asked = await author.get(`admin/quote-requests/${id}`);
  const [line] = asked['requested'] as { variantId: string; quantity: number }[];
  const revisions = `admin/quote-requests/${id}/revisions`;
  const drafted = await author.post(revisions, {
    lines: [{ variantId: line!.variantId, quantity: line!.quantity, unitAmountMinor: 200 }],
    shippingMinor: 5000,
    incoterm: 'DAP',
    paymentTerms: 'Paiement à la commande',
    minDays: 15,
    maxDays: 30,
    validUntil: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    reason: 'Première offre',
  });
  expect(drafted.status).toBe(201);
  expect((await author.post(`${revisions}/1/send`)).status).toBe(403);
  expect((await sender.post(`${revisions}/1/send`)).status).toBe(200);

  await lastMail(email, 'quote_sent');
  await page.goto(`/fr/devis/${id}`);
  await expect(page.getByRole('heading', { name: 'Offre n° 1' })).toBeVisible();
  await field(page, 'Votre message').fill('Le délai peut-il être plus court ?');
  await click(page, 'Envoyer le message');
  await expect(page.getByText('En discussion')).toBeVisible();

  // Mobile : pas de débordement ; au survol, rien ne bouge.
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.setViewportSize(size);
  await expectStillOnHover(page, 'devis');

  await click(page, 'Accepter l’offre et commander');
  await expect(page.getByText('Cochez les cases pour accepter l’offre.')).toBeVisible();
  await page.getByRole('checkbox', { name: /J’accepte cette offre/ }).check();
  await page.getByRole('checkbox', { name: /droits et taxes/ }).check();
  await click(page, 'Accepter l’offre et commander');
  await expect(page).toHaveURL(/\/fr\/commandes\/[0-9a-f-]{36}$/);
  await payOrder(page, page.url().split('/').pop()!);

  await page.goto(`/fr/devis/${id}`);
  await expect(page.getByText('Acceptée', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Voir la commande' })).toBeVisible();
  expect(errors).toEqual([]);
  await author.api.dispose();
  await sender.api.dispose();
});
