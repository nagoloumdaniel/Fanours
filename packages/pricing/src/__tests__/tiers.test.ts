import { describe, expect, it } from 'vitest';
import { numericToMinor, resolveUnitPrice } from '../tiers.js';

const tiers = [
  { minQty: 6, maxQty: 47, unitAmountMinor: 1200 },
  { minQty: 48, maxQty: null, unitAmountMinor: 900 },
];

describe('resolveUnitPrice', () => {
  it('prend le palier qui contient la quantité, bornes comprises', () => {
    expect(resolveUnitPrice(tiers, 47)?.unitAmountMinor).toBe(1200);
    expect(resolveUnitPrice(tiers, 48)?.unitAmountMinor).toBe(900);
    expect(resolveUnitPrice(tiers, 5)).toBeNull();
  });

  it('applique la règle prioritaire, remise en points de base arrondie', () => {
    const price = resolveUnitPrice(tiers, 12, [
      { priority: 3, minQty: 1, unitAmountMinor: 1000 },
      { priority: 1, minQty: 1, discountBps: 333 },
    ]);
    expect(price).toMatchObject({ unitAmountMinor: 1160, source: 'customer_rule' });
  });

  it('ignore une règle sous son seuil ou plus chère que le palier', () => {
    const rule = { priority: 1, minQty: 24, unitAmountMinor: 1100 };
    expect(resolveUnitPrice(tiers, 12, [rule])?.source).toBe('tier');
    expect(resolveUnitPrice(tiers, 48, [rule])?.unitAmountMinor).toBe(900);
  });

  it('lit un NUMERIC de la base', () => {
    expect(numericToMinor('10.5000', 'EUR')).toBe(1050);
    expect(numericToMinor('10.0000', 'EUR')).toBe(1000);
    expect(numericToMinor('100', 'EUR')).toBe(10_000);
    expect(() => numericToMinor('0.0125', 'EUR')).toThrow(/Précision/);
  });
});
