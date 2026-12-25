// Garde locale : un taux ou un seuil est une donnée en base, jamais une constante du code.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
// « vat » ne compte qu'en début de mot : « RESERVATION » n'est pas un taux.
const LITERAL =
  /([Rr]ate_?[Bb]ps|RATE_?BPS|[Tt]hreshold|THRESHOLD|[Dd]uty|DUTY|[Tt]ariff|TARIFF|(?<![A-Za-z])(vat|VAT)|Vat)\w*['"]?\s*[:=]\s*['"]?(0?\.\d+|[1-9][\d_]*(\.\d+)?)\b/;
// Données de démonstration locale : taux irréels, refusés hors base locale.
const ALLOWED = new Set(['packages/db/src/demo-seed.ts']);
const SKIPPED = new Set(['node_modules', 'dist', '.next', '__tests__', 'e2e']);

function sources(folder: string): string[] {
  return readdirSync(join(ROOT, folder), { withFileTypes: true }).flatMap((entry) => {
    const path = `${folder}/${entry.name}`;
    if (entry.isDirectory()) return SKIPPED.has(entry.name) ? [] : sources(path);
    return /(?<!\.test)\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

const offends = (line: string) => !/^\s*(\/\/|\*)/.test(line) && LITERAL.test(line);

describe('aucun taux en dur', () => {
  it('reconnaît un taux ou un seuil écrit dans le code', () => {
    expect(
      ['const vatRate = 0.2;', 'rateBps: 2000,', 'thresholdMinor = 15_000'].every(offends),
    ).toBe(true);
    expect(['rateBps: null,', 'const duty = rules.duty;', 'rateBps: 0,'].some(offends)).toBe(false);
  });

  it('ne trouve aucun taux ni seuil dans le code des applications et des paquets', () => {
    const found = ['apps', 'packages']
      .flatMap(sources)
      .filter((path) => !ALLOWED.has(path))
      .flatMap((path) =>
        readFileSync(join(ROOT, path), 'utf8')
          .split('\n')
          .flatMap((line, i) => (offends(line) ? [`${path}:${i + 1} ${line.trim()}`] : [])),
      );
    expect(found).toEqual([]);
  });
});
