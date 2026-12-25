/** Nombre de décimales par devise supportée (ISO 4217). */
export const CURRENCY_EXPONENTS = { EUR: 2, USD: 2, CNY: 2, GBP: 2 } as const;

export type CurrencyCode = keyof typeof CURRENCY_EXPONENTS;

export const CURRENCIES = Object.keys(CURRENCY_EXPONENTS) as CurrencyCode[];

export const REFERENCE_CURRENCY: CurrencyCode = 'EUR';

export function isCurrencyCode(value: string): value is CurrencyCode {
  return Object.hasOwn(CURRENCY_EXPONENTS, value);
}
