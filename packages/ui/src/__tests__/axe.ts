import axe from 'axe-core';
import { expect } from 'vitest';

/** jsdom ne calcule pas les couleurs : le contraste est prouvé par tokens.test.ts. */
export async function expectNoViolations(node: Element = document.body): Promise<void> {
  const { violations } = await axe.run(node, {
    rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
  });
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(' | ')}`)).toEqual([]);
}
