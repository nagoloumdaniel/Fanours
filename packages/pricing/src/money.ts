import { formatMoney as formatMinorUnits, type Locale } from '@fanours/i18n';
import { currencyExponent, type CurrencyCode } from './currency.js';

/** Montant entier d'unités mineures : jamais de flottant. */
export interface Money {
  readonly amountMinor: number;
  readonly currency: CurrencyCode;
}

export function safeAmount(amount: number): number {
  if (!Number.isSafeInteger(amount)) throw new RangeError('Montant hors des entiers sûrs.');
  return amount;
}

export function toMinorUnits(amountDecimal: string, currency: CurrencyCode): number {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(amountDecimal.trim());
  if (match === null) throw new TypeError('Montant décimal invalide.');
  const [, sign, integer = '', fraction = ''] = match;
  const exponent = currencyExponent(currency);
  if (fraction.length > exponent) {
    throw new RangeError(`Précision maximale de ${exponent} décimales pour ${currency}.`);
  }
  return safeAmount(Number(`${sign}${integer}${fraction.padEnd(exponent, '0')}`));
}

export function fromMinorUnits(amountMinor: number, currency: CurrencyCode): string {
  const exponent = currencyExponent(currency);
  const digits = String(Math.abs(safeAmount(amountMinor))).padStart(exponent + 1, '0');
  const sign = amountMinor < 0 ? '-' : '';
  // Sans unité mineure (XAF, XOF, JPY) : l'entier est le montant.
  if (exponent === 0) return `${sign}${digits}`;
  return `${sign}${digits.slice(0, -exponent)}.${digits.slice(-exponent)}`;
}

export function addMoney(a: Money, b: Money): Money {
  if (a.currency !== b.currency) {
    throw new RangeError('Devises différentes : aucune conversion implicite.');
  }
  return { amountMinor: safeAmount(a.amountMinor + b.amountMinor), currency: a.currency };
}

export function multiplyMoney(money: Money, quantity: number): Money {
  if (!Number.isSafeInteger(quantity) || quantity < 0) {
    throw new RangeError('La quantité doit être un entier positif ou nul.');
  }
  return { amountMinor: safeAmount(money.amountMinor * quantity), currency: money.currency };
}

export function formatMoney(money: Money, locale: Locale): string {
  return formatMinorUnits(money.amountMinor, money.currency, locale);
}
