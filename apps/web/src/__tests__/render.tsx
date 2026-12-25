import { I18nProvider, type Locale } from '@fanours/i18n';
import { render } from '@testing-library/react';
import axe from 'axe-core';
import type { ReactNode } from 'react';
import { expect, vi } from 'vitest';

export const renderIn = (node: ReactNode, locale: Locale = 'fr-FR') =>
  render(<I18nProvider locale={locale}>{node}</I18nProvider>);

/** jsdom ne calcule pas les couleurs : le contraste est prouvé dans @fanours/ui. */
export async function expectNoViolations(node: Element): Promise<void> {
  const { violations } = await axe.run(node, {
    rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
  });
  expect(violations.map((violation) => violation.id)).toEqual([]);
}

export function stubApi(status: number, payload: unknown) {
  const calls: { path: string; body: unknown }[] = [];
  vi.stubGlobal('fetch', (path: string, init: RequestInit) => {
    calls.push({ path, body: init.body ? JSON.parse(init.body as string) : undefined });
    return Promise.resolve(new Response(JSON.stringify(payload), { status }));
  });
  return calls;
}
