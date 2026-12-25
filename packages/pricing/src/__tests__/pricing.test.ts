import { describe, expect, it } from 'vitest';
import {
  addMoney,
  buildQuoteAmount,
  convertMoney,
  formatMoney,
  formatQuoteAmount,
  fromMinorUnits,
  isCurrencyCode,
  multiplyMoney,
  toMinorUnits,
  type Money,
} from '../index.js';

const eur = (amountMinor: number): Money => ({ amountMinor, currency: 'EUR' });
const ratedAt = new Date('2026-12-25T00:00:00Z');

describe('minor units', () => {
  it('convertit sans flottant intermédiaire', () => {
    expect(toMinorUnits('12.34', 'EUR')).toBe(1234);
    expect(toMinorUnits('0.05', 'EUR')).toBe(5);
    expect(toMinorUnits('-9.99', 'EUR')).toBe(-999);
    expect(toMinorUnits('1.15', 'EUR')).toBe(115);
    expect(fromMinorUnits(123456, 'EUR')).toBe('1234.56');
    expect(fromMinorUnits(-5, 'EUR')).toBe('-0.05');
  });

  it('refuse la précision excessive, le non numérique et les entiers non sûrs', () => {
    expect(() => toMinorUnits('1.005', 'EUR')).toThrow(RangeError);
    expect(() => toMinorUnits('12,34', 'EUR')).toThrow(TypeError);
    expect(() => toMinorUnits('90071992547409.93', 'EUR')).toThrow(RangeError);
    expect(() => fromMinorUnits(0.1 + 0.2, 'EUR')).toThrow(RangeError);
    expect(() => multiplyMoney(eur(Number.MAX_SAFE_INTEGER), 2)).toThrow(RangeError);
  });

  it('additionne et multiplie dans une seule devise', () => {
    expect(addMoney(eur(1250), eur(750))).toEqual(eur(2000));
    expect(() => addMoney(eur(1), { amountMinor: 1, currency: 'USD' })).toThrow(RangeError);
    expect(multiplyMoney(eur(250), 4)).toEqual(eur(1000));
    expect(() => multiplyMoney(eur(250), -1)).toThrow(RangeError);
    expect(() => multiplyMoney(eur(250), 1.5)).toThrow(RangeError);
  });
});

describe('devises et conversion', () => {
  it('reconnaît les codes supportés', () => {
    expect(isCurrencyCode('CNY')).toBe(true);
    expect(isCurrencyCode('XBT')).toBe(false);
    expect(isCurrencyCode('toString')).toBe(false);
  });

  it('convertit au taux décimal exact, arrondi vers le bas', () => {
    expect(convertMoney(eur(10000), 'USD', '0.92')).toEqual({ amountMinor: 9200, currency: 'USD' });
    expect(convertMoney(eur(999), 'USD', '0.92').amountMinor).toBe(919);
    // 0.29 * 100 vaut 28.999999999999996 en flottant.
    expect(convertMoney(eur(100), 'USD', '0.29').amountMinor).toBe(29);
    expect(() => convertMoney(eur(100), 'USD', '0')).toThrow(RangeError);
    expect(() => convertMoney(eur(100), 'USD', '1e3')).toThrow(RangeError);
  });

  it('garde le montant de référence, le taux et sa date', () => {
    const amount = buildQuoteAmount(eur(10000), 'USD', { rate: '0.92', ratedAt });
    expect(amount).toEqual({
      reference: eur(10000),
      display: { amountMinor: 9200, currency: 'USD' },
      isIndicative: true,
      exchange: { rate: '0.92', ratedAt },
    });
    expect(buildQuoteAmount(eur(10000), 'EUR')).toMatchObject({
      isIndicative: false,
      exchange: null,
    });
    expect(() => buildQuoteAmount(eur(1), 'USD')).toThrow(RangeError);
  });

  it('marque un montant converti comme indicatif, dans la langue demandée', () => {
    const amount = buildQuoteAmount(eur(10000), 'USD', { rate: '0.92', ratedAt });
    expect(formatQuoteAmount(amount, 'en')).toBe('$92.00 (indicative)');
    expect(formatQuoteAmount(amount, 'zh-CN')).toContain('仅供参考');
    expect(formatMoney(eur(123456), 'en')).toBe('€1,234.56');
  });
});
