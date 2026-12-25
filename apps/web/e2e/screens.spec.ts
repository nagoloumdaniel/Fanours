// Recette visuelle : chaque écran, trois langues, deux thèmes, mobile et bureau.
// Aucune capture de référence : des invariants vérifiables sans approbation humaine.
import { createRequire } from 'node:module';
import { expect, test, type Page } from '@playwright/test';
import { addMug, buyer, payOrder, placeOrder } from './shop-support';
import { expectStillOnHover, newEmail, watchErrors } from './support';

const AXE = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
const LOCALES = ['fr', 'en', 'zh-cn'];
const THEMES = ['light', 'dark'];
const WIDTHS = [360, 768, 1024, 1440];

interface Violation {
  id: string;
  impact: string;
  nodes: { target: string[] }[];
}

async function setTheme(page: Page, theme: string) {
  await page.evaluate((mode) => document.documentElement.setAttribute('data-theme', mode), theme);
}

/** Fin du chargement : plus de requête, plus de squelette. */
async function settle(page: Page) {
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
}

async function axe(page: Page, label: string): Promise<string[]> {
  await page.addScriptTag({ path: AXE });
  const found = await page.evaluate(async () => {
    const run = (window as unknown as { axe: { run: (c: unknown, o: unknown) => unknown } }).axe
      .run;
    const result = (await run(document, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    })) as { violations: Violation[] };
    return result.violations;
  });
  return found.map(
    (v) => `${label} : ${v.id} (${v.impact}) ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
  );
}

/** Part de l'écran peinte dans la couleur primaire : elle reste un accent. */
const primaryShare = (page: Page) =>
  page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement('i'));
    probe.style.backgroundColor = 'var(--color-primary)';
    const primary = getComputedStyle(probe).backgroundColor;
    probe.remove();
    let area = 0;
    for (const node of document.querySelectorAll('body, body *')) {
      const style = getComputedStyle(node);
      if (style.backgroundColor !== primary && !style.backgroundImage.includes(primary)) continue;
      const box = node.getBoundingClientRect();
      const width = Math.min(box.right, window.innerWidth) - Math.max(box.left, 0);
      const height = Math.min(box.bottom, window.innerHeight) - Math.max(box.top, 0);
      area += Math.max(0, width) * Math.max(0, height);
    }
    return area / (window.innerWidth * window.innerHeight);
  });

/** Acheteur avec une commande payée, une commande impayée et un article au panier. */
async function prepare(page: Page) {
  await buyer(page, newEmail('ecrans'));
  const paid = await placeOrder(page);
  await payOrder(page, paid);
  const pending = await placeOrder(page);
  await page.goto(`/fr/commandes/${pending}`);
  await page.getByRole('button', { name: 'Payer', exact: true }).click();
  await expect(page).toHaveURL(/\/fr\/paiement\//);
  const sandbox = page.url().split('/fr/')[1]!;
  await addMug(page);
  return [
    '',
    'catalogue',
    'catalogue?q=zzz-aucun-resultat',
    'produits/demo-tasse',
    'panier',
    'checkout',
    `checkout/confirmation?order=${pending}`,
    'commandes',
    `commandes/${pending}`,
    `commandes/${paid}`,
    `commandes/${paid}/paiement`,
    sandbox,
    'factures',
    'notifications',
    'account',
    'account/adresses',
    'conditions',
    'confidentialite',
    'mentions-legales',
    'contact',
    'page-inconnue',
  ];
}

test('écrans : langues, thèmes, largeurs, axe, survol, console', async ({ page, context }) => {
  test.setTimeout(900_000);
  await context.setExtraHTTPHeaders({ 'x-forwarded-for': '10.50.0.1' });
  const errors = watchErrors(page);
  const paths = await prepare(page);
  const problems: string[] = [];

  for (const [index, locale] of LOCALES.entries()) {
    // Une adresse par langue : la limite d'appels ne se cumule pas sur tout le test.
    await context.setExtraHTTPHeaders({ 'x-forwarded-for': `10.50.0.${index + 2}` });
    for (const path of paths) {
      const url = `/${locale}/${path}`;
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(url);
      await settle(page);
      const raw = (await page.locator('body').innerText()).match(/\{\w+\}/g);
      if (raw) problems.push(`${url} : texte non rempli ${raw.join(' ')}`);
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 800 });
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        if (overflow > 0) problems.push(`${url} à ${width} : débordement de ${overflow}px`);
        const share = await primaryShare(page);
        if (share > 0.15)
          problems.push(`${url} à ${width} : primaire ${Math.round(share * 100)} %`);
      }
      for (const theme of THEMES) {
        await setTheme(page, theme);
        for (const width of [360, 1440]) {
          await page.setViewportSize({ width, height: 800 });
          problems.push(...(await axe(page, `${url} ${theme} ${width}`)));
        }
      }
      if (locale === 'fr') await expectStillOnHover(page, url);
    }
  }
  expect.soft(problems).toEqual([]);
  expect(errors.filter((error) => !error.includes('404'))).toEqual([]);
});

test('un prix identique sur la grille, la fiche, le tableau et le JSON-LD', async ({
  page,
  context,
}) => {
  await context.setExtraHTTPHeaders({ 'x-forwarded-for': '10.51.0.1' });
  await page.goto('/fr/catalogue');
  const links = page.locator('main ul a[href*="/produits/"]');
  await expect(links.first()).toBeVisible();
  const cards = await links.evaluateAll((nodes) =>
    nodes.map((node) => ({
      href: node.getAttribute('href')!,
      price: /(\d+,\d{2})\s*€/.exec(
        node.closest('article')!.querySelector('p')!.textContent ?? '',
      )?.[1],
    })),
  );
  expect(cards.length).toBeGreaterThan(0);
  for (const card of cards) {
    await page.goto(card.href);
    // Un délai non renseigné ne s'affiche pas.
    await expect.soft(page.getByText(/0 à 0 jours/), card.href).toHaveCount(0);
    const data = JSON.parse(
      (await page.locator('script[type="application/ld+json"]').textContent())!,
    ) as { offers?: { price: string } }[];
    const offer = data[0]!.offers?.price;
    if (offer === undefined) continue;
    const expected = offer.replace('.', ',');
    expect.soft(card.price, `${card.href} : carte`).toBe(expected);
    const first = page.getByRole('table').first().locator('tbody tr').first().locator('td').last();
    await expect.soft(first, `${card.href} : tableau`).toContainText(expected);
    await expect
      .soft(page.locator('form [role="status"]'), `${card.href} : bloc titre`)
      .toContainText(expected);
  }
});
