/**
 * Code ISO 4217. Les devises acceptées à la vente sont dans la table `currency` ;
 * les décimales sont celles d'ISO 4217 (0 pour XAF, XOF et JPY), lues dans Intl.
 */
export type CurrencyCode = string;

export const REFERENCE_CURRENCY: CurrencyCode = 'EUR';

const ISO_CODES: ReadonlySet<string> = new Set(Intl.supportedValuesOf('currency'));

export function isCurrencyCode(value: string): boolean {
  return ISO_CODES.has(value);
}

export function currencyExponent(currency: CurrencyCode): number {
  if (!isCurrencyCode(currency)) throw new RangeError('Devise inconnue.');
  const format = new Intl.NumberFormat('en', { style: 'currency', currency });
  return format.resolvedOptions().maximumFractionDigits ?? 2;
}
