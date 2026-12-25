'use client';

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { formatDate, formatMoney, formatNumber } from './format.js';
import type { Locale } from './locales.js';
import { createTranslator, type Translate } from './translate.js';

interface I18nContextValue {
  readonly locale: Locale;
  readonly t: Translate;
  readonly formatMoney: (amountMinor: number, currency: string) => string;
  readonly formatDate: (value: Date, options?: Intl.DateTimeFormatOptions) => string;
  readonly formatNumber: (value: number, options?: Intl.NumberFormatOptions) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export interface I18nProviderProps {
  readonly locale: Locale;
  readonly children: ReactNode;
}

export function I18nProvider({ locale, children }: I18nProviderProps) {
  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      t: createTranslator(locale),
      formatMoney: (amountMinor, currency) => formatMoney(amountMinor, currency, locale),
      formatDate: (date, options) => formatDate(date, locale, options),
      formatNumber: (number, options) => formatNumber(number, locale, options),
    }),
    [locale],
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const context = useContext(I18nContext);
  if (context === null) throw new Error('useI18n doit être utilisé dans un I18nProvider.');
  return context;
}
