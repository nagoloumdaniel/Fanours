import { describe, expect, it } from 'vitest';
import { exceedsHeldCaps } from '../purchase-rules.js';

describe('plafonds d’un compte', () => {
  it('compte les unités', () => {
    expect(exceedsHeldCaps(10_000, [])).toBe(false);
    expect(exceedsHeldCaps(10_001, [])).toBe(true);
  });

  it('additionne les devises en fraction de leur plafond', () => {
    const half = { currency: 'EUR', totalMinor: 1_000_000 };
    expect(exceedsHeldCaps(1, [half, { currency: 'XAF', totalMinor: 6_500_000 }])).toBe(false);
    expect(exceedsHeldCaps(1, [half, { currency: 'XAF', totalMinor: 6_500_001 }])).toBe(true);
    expect(exceedsHeldCaps(1, [{ currency: 'CHF', totalMinor: 2_000_001 }])).toBe(true);
  });
});
