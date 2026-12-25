import { describe, expect, it } from 'vitest';
import { resolvePurchaseRules } from '../purchase-rules.js';

const base = {
  salesModes: ['wholesale'],
  requestedMode: 'wholesale',
  moq: 6,
  orderMultiple: 12,
  quantity: 12,
} as const;

describe('resolvePurchaseRules', () => {
  it('accepte un multiple au-dessus du minimum', () => {
    expect(resolvePurchaseRules(base).allowed).toBe(true);
  });

  it('refuse le détail quand le produit est réservé au gros', () => {
    expect(resolvePurchaseRules({ ...base, requestedMode: 'retail', quantity: 1 }).reason).toBe(
      'sales_mode_disabled',
    );
  });

  it('propose la prochaine quantité valide', () => {
    expect(resolvePurchaseRules({ ...base, quantity: 7 })).toMatchObject({
      reason: 'not_a_multiple',
      nextValidQuantity: 12,
    });
    expect(resolvePurchaseRules({ ...base, quantity: 3 })).toMatchObject({
      reason: 'below_moq',
      nextValidQuantity: 12,
    });
  });

  it('fait primer la variante et ignore le MOQ au détail', () => {
    expect(resolvePurchaseRules({ ...base, variantMoq: 24 }).reason).toBe('below_moq');
    const retail = resolvePurchaseRules({
      ...base,
      salesModes: ['retail'],
      requestedMode: 'retail',
      quantity: 1,
    });
    expect(retail.allowed).toBe(true);
  });

  it.each([0, -6, 1.5, Number.NaN])('refuse la quantité %s', (quantity) => {
    expect(resolvePurchaseRules({ ...base, quantity }).reason).toBe('invalid_quantity');
  });
});
