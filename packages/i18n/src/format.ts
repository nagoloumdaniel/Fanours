import type { Locale } from './locales.js';

/** `amountMinor` est un entier d'unités mineures ; les décimales viennent d'ISO 4217 via Intl. */
export function formatMoney(amountMinor: number, currency: string, locale: Locale): string {
  if (!Number.isSafeInteger(amountMinor)) {
    throw new TypeError('formatMoney requiert un entier d’unités mineures.');
  }
  const formatter = new Intl.NumberFormat(locale, { style: 'currency', currency });
  const exponent = formatter.resolvedOptions().maximumFractionDigits ?? 2;
  return formatter.format(amountMinor / 10 ** exponent);
}

export function formatNumber(
  value: number,
  locale: Locale,
  options?: Intl.NumberFormatOptions,
): string {
  return new Intl.NumberFormat(locale, options).format(value);
}

export function formatDate(
  value: Date,
  locale: Locale,
  options: Intl.DateTimeFormatOptions = { dateStyle: 'medium' },
): string {
  return new Intl.DateTimeFormat(locale, options).format(value);
}
