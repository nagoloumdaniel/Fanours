import { expect, test } from '@playwright/test';
import { expectNoScroll, watchErrors } from './support';

const AUTH = ['login', 'register', 'verify-email', 'forgot-password', 'reset-password'];
const SITE = [
  '',
  'catalogue',
  'panier',
  'commandes',
  'conditions',
  'confidentialite',
  'mentions-legales',
  'contact',
];

for (const locale of ['fr', 'en', 'zh-cn']) {
  test(`pages d’authentification sans défilement (${locale})`, async ({ page }) => {
    const errors = watchErrors(page);
    for (const path of AUTH) {
      await page.goto(`/${locale}/${path}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expectNoScroll(page, `${locale}/${path}`);
    }
    expect(errors).toEqual([]);
  });

  test(`pages publiques sans débordement (${locale})`, async ({ page }) => {
    const errors = watchErrors(page);
    for (const width of [360, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      for (const path of SITE) {
        const response = await page.goto(`/${locale}/${path}`);
        expect(response?.status()).toBe(200);
        await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        expect.soft(overflow, `${path} à ${width}`).toBeLessThanOrEqual(0);
      }
    }
    expect(errors).toEqual([]);
  });
}

test('langue du navigateur, 404, en-têtes et accès privé', async ({ page, request }) => {
  const redirect = await request.get('/', {
    headers: { 'accept-language': 'zh-CN' },
    maxRedirects: 0,
  });
  expect(redirect.headers()['location']).toContain('/zh-cn');

  const missing = await page.goto('/en/nothing-here');
  expect(missing?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();

  const reset = await request.get('/fr/reset-password');
  expect(reset.headers()['cache-control']).toBe('no-store');
  expect(reset.headers()['referrer-policy']).toBe('no-referrer');
  const session = await request.get('/api/v1/auth/session');
  expect(session.status()).toBe(401);
  expect(session.headers()['cache-control']).toBe('no-store');

  await page.goto('/fr/account');
  await expect(page).toHaveURL(/\/fr\/login$/);
});

test('aucun élément ne bouge au survol, le thème choisi persiste', async ({ page }) => {
  for (const path of ['/fr', '/fr/login']) {
    await page.goto(path);
    const targets = page.locator('a:visible:not(.skip-link), button:visible');
    for (const target of await targets.all()) {
      const read = () =>
        target.evaluate((node) => {
          const box = node.getBoundingClientRect();
          const style = getComputedStyle(node);
          return [
            box.x + window.scrollX,
            box.y + window.scrollY,
            box.width,
            box.height,
            style.transform,
            style.scale,
            style.translate,
          ];
        });
      await page.mouse.move(0, 0);
      const before = await read();
      await target.hover({ force: true });
      await page.waitForTimeout(250);
      expect(await read()).toEqual(before);
    }
  }
  await page.getByRole('button', { name: /^Thème/ }).click();
  await page.getByRole('button', { name: /^Thème/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});
