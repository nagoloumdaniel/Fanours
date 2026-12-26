/** Décimales d'une devise : 0 pour le yen et le franc CFA, 2 pour l'euro. */
const digits = (currency: string) =>
  new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
    .maximumFractionDigits ?? 2;

export const toMinor = (value: string, currency: string) =>
  Math.round(Number(value.replace(',', '.')) * 10 ** digits(currency));

export const fromMinor = (minor: number, currency: string) =>
  (minor / 10 ** digits(currency)).toFixed(digits(currency));
