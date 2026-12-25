// Dérive les icônes PWA et l'image de partage de app/icon.svg (logo provisoire).
// Lancer après tout changement du logo : node scripts/pwa-icons.mjs
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { root } from './local-stack.mjs';

const source = readFileSync(join(root, 'apps/web/src/app/icon.svg'), 'utf8');
const out = join(root, 'apps/web/public/icons');
const rose = /<rect width="32" height="32" rx="9" fill="(#[0-9a-f]{6})"/.exec(source)?.[1];
if (!rose) throw new Error('icon.svg : fond introuvable.');
const sized = (px) => source.replace('<svg ', `<svg width="${px}" height="${px}" `);

// Fond plein : le système découpe lui-même les icônes masquables et celle d'iOS.
const bleed = (px) =>
  `<div style="width:${px}px;height:${px}px;display:grid;place-items:center;background:${rose}">${sized(px * 0.8)}</div>`;
const card = `<div style="width:1200px;height:630px;display:grid;place-items:center;background:#f7f8fb">${sized(280)}</div>`;

const images = [
  ['icon-192.png', 192, 192, sized(192)],
  ['icon-512.png', 512, 512, sized(512)],
  ['maskable-512.png', 512, 512, bleed(512)],
  ['apple-touch-icon.png', 180, 180, bleed(180)],
  ['og.png', 1200, 630, card],
];

mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage();
for (const [name, width, height, html] of images) {
  await page.setViewportSize({ width, height });
  await page.setContent(`<body style="margin:0;line-height:0">${html}</body>`);
  await page.screenshot({ path: join(out, name), omitBackground: true });
}
await browser.close();
