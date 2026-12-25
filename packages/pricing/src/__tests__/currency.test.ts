import { describe, expect, it } from 'vitest';
import { currencyExponent } from '../currency.js';
import { formatMoney, fromMinorUnits, multiplyMoney, toMinorUnits } from '../money.js';
import { convertMoney } from '../quote.js';
import { numericToMinor, resolveUnitPrice } from '../tiers.js';

describe.each(['XAF', 'XOF', 'JPY'])('devise sans unité mineure : %s', (currency) => {
  it('n’a aucune décimale, dans les deux sens', () => {
    expect(currencyExponent(currency)).toBe(0);
    expect(toMinorUnits('1500', currency)).toBe(1500);
    expect(fromMinorUnits(1500, currency)).toBe('1500');
    expect(fromMinorUnits(-5, currency)).toBe('-5');
    expect(numericToMinor('1500.0000', currency)).toBe(1500);
    expect(numericToMinor('10.0000', currency)).toBe(10);
    expect(() => toMinorUnits('15.5', currency)).toThrow(RangeError);
  });

  it('calcule et convertit sans facteur 100', () => {
    expect(multiplyMoney({ amountMinor: 1500, currency }, 6).amountMinor).toBe(9000);
    expect(convertMoney({ amountMinor: 1000, currency: 'EUR' }, currency, '655.957')).toEqual({
      amountMinor: 6559,
      currency,
    });
    expect(convertMoney({ amountMinor: 6560, currency }, 'EUR', '0.001524').amountMinor).toBe(999);
    const price = resolveUnitPrice([{ minQty: 1, maxQty: null, unitAmountMinor: 999 }], 2, [
      { priority: 1, minQty: 1, discountBps: 1000 },
    ]);
    expect(price?.unitAmountMinor).toBe(899);
  });

  it('s’affiche sans décimales', () => {
    expect(formatMoney({ amountMinor: 1500, currency }, 'en')).not.toMatch(/[.]\d/);
  });
});

it.each(['EUR', 'USD', 'CNY'])('garde deux décimales pour %s', (currency) => {
  expect(currencyExponent(currency)).toBe(2);
  expect(fromMinorUnits(1500, currency)).toBe('15.00');
});

it('refuse une devise hors ISO 4217', () => {
  expect(() => currencyExponent('ABC')).toThrow(RangeError);
});
