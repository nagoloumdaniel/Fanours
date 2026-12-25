import { createTranslator, type Locale } from '@fanours/i18n';
import { CURRENCY_EXPONENTS, type CurrencyCode } from './currency.js';
import { formatMoney, safeAmount, type Money } from './money.js';

export interface ExchangeRate {
  /** Unités de la devise cible pour une unité source, en décimal exact (« 0.92 »). */
  readonly rate: string;
  readonly ratedAt: Date;
}

export interface QuoteAmount {
  /** Montant dans la devise de transaction : le seul débité. */
  readonly reference: Money;
  readonly display: Money;
  readonly isIndicative: boolean;
  readonly exchange: ExchangeRate | null;
}

/** Arithmétique entière, arrondi vers le bas à l'unité mineure. */
export function convertMoney(money: Money, target: CurrencyCode, rate: string): Money {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(rate);
  const [, integer = '', fraction = ''] = match ?? [];
  const scaled = BigInt(`${integer}${fraction}` || '0');
  if (scaled <= 0n) throw new RangeError('Taux de conversion invalide.');

  const numerator = BigInt(money.amountMinor) * scaled * 10n ** BigInt(CURRENCY_EXPONENTS[target]);
  const denominator = 10n ** BigInt(fraction.length + CURRENCY_EXPONENTS[money.currency]);
  return { amountMinor: safeAmount(Number(numerator / denominator)), currency: target };
}

export function buildQuoteAmount(
  reference: Money,
  displayCurrency: CurrencyCode,
  exchange?: ExchangeRate,
): QuoteAmount {
  if (reference.currency === displayCurrency) {
    return { reference, display: reference, isIndicative: false, exchange: null };
  }
  if (exchange === undefined) throw new RangeError('Taux de conversion absent.');
  return {
    reference,
    display: convertMoney(reference, displayCurrency, exchange.rate),
    isIndicative: true,
    exchange,
  };
}

export function formatQuoteAmount(amount: QuoteAmount, locale: Locale): string {
  const formatted = formatMoney(amount.display, locale);
  if (!amount.isIndicative) return formatted;
  return createTranslator(locale)('money.indicative', { amount: formatted });
}
