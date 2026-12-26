import { execFileSync, execSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, type APIRequestContext, type Page } from '@playwright/test';

export const PASSWORD = 'un mot de passe solide';
export const newEmail = (name: string) => `${name}-${randomUUID().slice(0, 8)}@exemple.fr`;

interface State {
  readonly mailDir: string;
  readonly ownerUrl: string;
}
export const state = () =>
  JSON.parse(readFileSync(join(process.cwd(), '.local', 'e2e', 'state.json'), 'utf8')) as State;

interface Mail {
  readonly kind: string;
  readonly to: string;
  readonly text: string;
}

/** Lit le dernier e-mail écrit par le serveur de test : jeton et code, comme le destinataire. */
export async function lastMail(to: string, kind: string) {
  let found: Mail | undefined;
  await expect
    .poll(() => {
      const { mailDir } = state();
      found = readdirSync(mailDir)
        .sort()
        .map((file) => JSON.parse(readFileSync(join(mailDir, file), 'utf8')) as Mail)
        .findLast((mail) => mail.to === to && mail.kind === kind);
      return found !== undefined;
    })
    .toBe(true);
  const text = found!.text;
  const link = /https?:\/\/\S+#token=[\w-]+/.exec(text)?.[0] ?? '';
  return { link, code: /\b\d{6}\b/.exec(text.replace(link, ''))?.[0] ?? '' };
}

/** Code TOTP (RFC 6238) du pas courant, ou du suivant : un code ne sert qu'une fois. */
export function totp(secret: string, offset = 0): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = [...secret].map((c) => alphabet.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + offset));
  const digest = createHmac('sha1', key).update(counter).digest();
  const at = digest.readUInt8(digest.length - 1) & 0x0f;
  return String((digest.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

export async function typeCode(page: Page, code: string) {
  await page.getByRole('group').getByRole('textbox').first().click();
  await page.keyboard.type(code);
}

/** Ce que fait l'exploitant : attribuer un rôle puis remettre un jeton d'enrôlement. */
export function grantRole(email: string, role: string) {
  sql(
    `INSERT INTO user_role (user_id, role_code, is_bootstrap) SELECT id, '${role}', true FROM "user" WHERE email_normalized = '${email}'`,
  );
}

/** Requête sur la base jetable, avec son propriétaire. */
export function sql(query: string): string {
  return execFileSync('docker', [
    'exec',
    'fanours-e2e-postgres',
    'psql',
    '-U',
    'fanours_owner',
    '-d',
    'fanours',
    '-v',
    'ON_ERROR_STOP=1',
    '-tAc',
    query,
  ])
    .toString()
    .trim();
}

export function operatorToken(email: string): string {
  const output = execSync(`pnpm --silent auth:mfa-token ${email}`, {
    encoding: 'utf8',
    env: { ...process.env, DATABASE_MIGRATION_URL: state().ownerUrl },
  });
  return output.trim().split('\n').pop()!.trim();
}

const VIEWPORTS = [
  [360, 640],
  [390, 844],
  [768, 1024],
  [1280, 720],
  [1366, 768],
  [1440, 900],
  [1920, 1080],
] as const;

/** Aucune page d'authentification ne défile ni ne coupe un élément, en clair et en sombre. */
export async function expectNoScroll(page: Page, label: string) {
  const before = page.viewportSize()!;
  const problems: string[] = [];
  for (const [width, height] of VIEWPORTS) {
    await page.setViewportSize({ width, height });
    for (const theme of ['light', 'dark']) {
      const found = await page.evaluate((mode) => {
        document.documentElement.setAttribute('data-theme', mode);
        window.scrollTo(0, 0);
        const root = document.documentElement;
        const out: string[] = [];
        if (root.scrollHeight > window.innerHeight) out.push(`hauteur ${root.scrollHeight}`);
        if (root.scrollWidth > window.innerWidth) out.push(`largeur ${root.scrollWidth}`);
        for (const node of document.querySelectorAll('h1, a, button, input, img, li, code')) {
          const box = node.getBoundingClientRect();
          if (box.width <= 1 || node.closest('.skip-link')) continue;
          if (
            box.left < 0 ||
            box.right > window.innerWidth + 0.5 ||
            box.bottom > window.innerHeight + 0.5
          ) {
            out.push(`coupé : ${node.tagName} ${node.textContent?.slice(0, 30) ?? ''}`);
          }
        }
        return out;
      }, theme);
      problems.push(...found.map((problem) => `${label} ${width}x${height} ${theme} : ${problem}`));
    }
  }
  await page.setViewportSize(before);
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
  expect.soft(problems).toEqual([]);
}

/** Erreurs de console et exceptions de la page, hors réponses 4xx attendues. */
export function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
      errors.push(message.text());
    }
  });
  return errors;
}

/** Survole chaque lien, bouton et option : ni la boîte ni la transformation ne changent. */
export async function expectStillOnHover(page: Page, label: string) {
  const targets = page.locator(
    'a:visible:not(.skip-link), button:visible:not(:disabled), label:visible, li:visible',
  );
  const moved: string[] = [];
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
        ].join(' ');
      });
    await page.mouse.move(0, 0);
    // Le menu latéral défile : ce défilement n'est pas un effet du survol.
    await target.scrollIntoViewIfNeeded();
    const before = await read();
    await target.hover({ force: true });
    await page.waitForTimeout(200);
    const after = await read();
    if (after !== before) moved.push(`${label} : ${await target.textContent()}`);
  }
  await page.mouse.move(0, 0);
  expect.soft(moved).toEqual([]);
}

export interface Staff {
  readonly api: APIRequestContext;
  readonly email: string;
  /** Secret TOTP de ce compte de test, pour rejouer la connexion dans le navigateur. */
  readonly secret: string;
  send(method: 'PUT' | 'PATCH', path: string, body: unknown): Promise<number>;
  post(path: string, body?: unknown): Promise<{ status: number; data: Record<string, unknown> }>;
  get(path: string): Promise<Record<string, unknown>>;
}

/** Compte d'équipe avec second facteur, comme le fait l'exploitant. */
export async function staff(
  create: () => Promise<APIRequestContext>,
  role = 'finance_manager',
): Promise<Staff> {
  const api = await create();
  const email = newEmail('equipe');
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
  await post('auth/signin', { email, password: PASSWORD });
  // Un compte qui a un rôle n'enrôle son second facteur qu'avec le jeton de l'exploitant.
  const enrolled = await post('mfa/enroll', {
    password: PASSWORD,
    enrollmentToken: operatorToken(email),
  });
  const confirmed = await post('mfa/enroll/confirm', {
    code: totp(enrolled.data['secret'] as string),
  });
  expect(confirmed.status).toBe(200);
  const get = async (path: string) =>
    ((await (await api.get(`/api/v1/${path}`)).json()) as { data: Record<string, unknown> }).data;
  const send = async (method: 'PUT' | 'PATCH', path: string, body: unknown) =>
    (
      await api.fetch(`/api/v1/${path}`, {
        method,
        data: body as object,
        headers: { 'x-csrf-token': csrf },
      })
    ).status();
  return { api, post, get, send, email, secret: enrolled.data['secret'] as string };
}

const AXE = createRequire(import.meta.url).resolve('axe-core/axe.min.js');

interface Violation {
  id: string;
  impact: string;
  nodes: { target: string[] }[];
}

/** Violations WCAG A et AA de la page, une ligne par règle. */
export async function axe(page: Page, label: string): Promise<string[]> {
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
