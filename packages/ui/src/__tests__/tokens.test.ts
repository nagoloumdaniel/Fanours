// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8');

function block(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  expect(start, selector).toBeGreaterThanOrEqual(0);
  const body = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries(
    [...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(
      (m) => [m[1], m[2]!.trim()] as [string, string],
    ),
  );
}

const light = block(':root');
const dark = block(":root[data-theme='dark']");
const autoDark = block(":root:not([data-theme='light'])");

function luminance(hex: string): number {
  expect(hex).toMatch(/^#[0-9a-f]{6}$/);
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

const TEXT_PAIRS = [
  ['--color-text', '--color-bg'],
  ['--color-text', '--color-surface'],
  ['--color-text', '--color-accent'],
  ['--color-text-muted', '--color-bg'],
  ['--color-text-muted', '--color-surface'],
  ['--color-link', '--color-bg'],
  ['--color-text-on-primary', '--color-primary'],
  ['--color-text-on-primary', '--color-cta-end'],
  ['--color-text-on-error', '--color-error'],
  ['--color-success', '--color-success-bg'],
  ['--color-warning', '--color-warning-bg'],
  ['--color-error', '--color-error-bg'],
  ['--color-error', '--color-surface'],
  ['--color-info', '--color-info-bg'],
  ['--color-neutral', '--color-neutral-bg'],
] as const;

describe('tokens.css', () => {
  it('garde des fonds neutres et le rose en accent', () => {
    expect(light).toMatchObject({
      '--color-bg': '#f7f8fb',
      '--color-text': '#171a24',
      '--color-primary': '#d81b75',
      '--color-accent': '#eef0f6',
    });
    expect(dark).toMatchObject({
      '--color-bg': '#0f1116',
      '--color-text': '#f1f3f8',
      '--color-primary': '#ff70b7',
      '--color-accent': '#272c39',
    });
  });

  it('garde le sombre automatique identique au sombre explicite', () => {
    expect(autoDark).toEqual(dark);
  });

  it.each(TEXT_PAIRS)('contraste AA %s sur %s en clair et en sombre', (fg, bg) => {
    expect(ratio(light[fg]!, light[bg]!), 'clair').toBeGreaterThanOrEqual(4.5);
    expect(ratio(dark[fg]!, dark[bg]!), 'sombre').toBeGreaterThanOrEqual(4.5);
  });

  it('contraste 3:1 pour la bordure de champ et la palette de graphiques', () => {
    for (const theme of [light, dark]) {
      for (const token of ['--color-border-input', '--color-chart-1', '--color-chart-5']) {
        expect(ratio(theme[token]!, theme['--color-surface']!), token).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("porte l'échelle de rayons 8/12/16/24 et le conteneur 1380px", () => {
    expect(light).toMatchObject({
      '--radius-sm': '8px',
      '--radius-md': '12px',
      '--radius-lg': '16px',
      '--radius-xl': '24px',
      '--content-max': '1380px',
    });
  });
});
