// Gate 1 : en-têtes, CSP, service worker, SEO et journal d'audit, dans un vrai navigateur.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { buyer } from './shop-support';
import { newEmail, watchErrors } from './support';

const psql = (args: string[], input?: string) =>
  execFileSync(
    'docker',
    // prettier-ignore
    ['exec', '-i', 'fanours-e2e-postgres', 'psql', '-U', 'fanours_owner', '-d', 'fanours',
      '-v', 'ON_ERROR_STOP=1', '-tA', ...args],
    { encoding: 'utf8', input },
  );

let violations: string[] = [];
let errors: string[] = [];

test.beforeEach(async ({ page, context }) => {
  await context.setExtraHTTPHeaders({ 'x-forwarded-for': `10.40.0.${test.info().line % 250}` });
  errors = watchErrors(page);
  violations = [];
  await page.exposeFunction('reportViolation', (text: string) => violations.push(text));
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      const report = (window as unknown as { reportViolation: (text: string) => void })
        .reportViolation;
      report(`${event.violatedDirective} ${event.blockedURI}`);
    });
  });
});

test.afterEach(() => {
  expect(violations).toEqual([]);
});

const SECURITY_HEADERS = [
  'content-security-policy',
  'strict-transport-security',
  'x-content-type-options',
  'x-frame-options',
  'referrer-policy',
  'permissions-policy',
];

test('le site et l API posent les en-têtes de sécurité', async ({ request }) => {
  for (const url of ['/fr', '/en/panier', '/api/healthz', 'http://127.0.0.1:4010/healthz']) {
    const response = await request.get(url);
    expect(response.status(), url).toBe(200);
    for (const header of SECURITY_HEADERS) {
      expect(response.headers()[header], `${url} ${header}`).toBeDefined();
    }
    expect(response.headers()['content-security-policy']).not.toMatch(/script-src[^;]*unsafe/);
  }
  expect((await request.get('/en/panier')).headers()['x-robots-tag']).toContain('noindex');
  // L'API ne répond qu'au site : un appel direct est refusé, avec ou sans adresse inventée.
  const direct = await request.get('http://127.0.0.1:4010/readyz', {
    headers: { 'x-forwarded-for': '203.0.113.9' },
  });
  expect(direct.status()).toBe(403);
  expect((await request.get('/api/readyz')).status()).toBe(404);
});

test('les pages s hydratent sans violation de la CSP', async ({ page }) => {
  for (const path of ['/fr', '/en/catalogue', '/zh-cn/produits/demo-tasse', '/fr/login']) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  }
  expect(errors).toEqual([]);
});

const cachedPaths = (page: Page) =>
  page.evaluate(async () => {
    const found: string[] = [];
    for (const name of await caches.keys()) {
      for (const request of await (await caches.open(name)).keys()) {
        found.push(new URL(request.url).pathname);
      }
    }
    return found;
  });

test('le cache du service worker ne garde aucune page privée', async ({ page, context }) => {
  await buyer(page, newEmail('cache'));
  await page.goto('/fr');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  for (const path of [
    '/fr/catalogue',
    '/fr/panier',
    '/fr/account',
    '/fr/commandes',
    '/fr/factures',
    '/fr/checkout',
  ]) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
  }
  await expect.poll(() => cachedPaths(page)).toContain('/fr/catalogue');
  const paths = await cachedPaths(page);
  const pages = paths.filter((path) => !/^\/(_next\/static|icons)\//.test(path));
  // Seules des pages publiques ; rien du compte, du panier ni des commandes.
  for (const path of pages) expect(['/fr', '/fr/catalogue', '/offline.html']).toContain(path);
  expect(pages).toContain('/offline.html');

  await context.setOffline(true);
  await page.goto('/fr/commandes');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Hors ligne');
  await context.setOffline(false);
});

test('le SEO technique est en place', async ({ page, request }) => {
  await page.goto('/en');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', /\/en$/);
  await expect(page.locator('link[rel="alternate"][hreflang]')).toHaveCount(4);
  const jsonLd = await page.locator('script[type="application/ld+json"]').first().textContent();
  expect(jsonLd).toContain('SearchAction');

  const robots = await (await request.get('/robots.txt')).text();
  expect(robots).toContain('Disallow: /en/panier');
  const index = await (await request.get('/sitemap.xml')).text();
  expect(index).toContain('/sitemaps/zh-cn-products.xml');
  const products = await (await request.get('/sitemaps/fr-products.xml')).text();
  expect(products).toContain('/fr/produits/demo-tasse');

  const manifest = (await (await request.get('/manifest.webmanifest')).json()) as {
    icons: { src: string }[];
  };
  for (const { src } of manifest.icons) {
    expect((await request.get(src)).status(), src).toBe(200);
  }
});

test('un refus d accès est journalisé et la chaîne d audit tient', async ({ page }) => {
  const email = newEmail('audit');
  await buyer(page, email);
  const refused = await page.request.get('/api/v1/admin/audit-log');
  expect(refused.status()).toBe(403);

  const actions = psql([
    '-c',
    `SELECT a.action FROM audit_log a JOIN "user" u ON u.id = a.actor_id WHERE u.email_normalized = '${email}'`,
  ]);
  expect(actions).toContain('auth.signin');
  expect(actions).toContain('rbac.denied');
  psql([], readFileSync(join(process.cwd(), 'ops', 'backup', 'assertions.sql'), 'utf8'));
});
