import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LOCALE,
  DICTIONARIES,
  I18nProvider,
  LOCALES,
  SUPPORTED_LOCALES,
  createTranslator,
  detectLocaleFromAcceptLanguage,
  formatMoney,
  formatNumber,
  isLocale,
  localeToRoute,
  routeToLocale,
  useI18n,
  type MessageKey,
} from '../index.js';

const reference = DICTIONARIES[DEFAULT_LOCALE];
const placeholders = (message: string) =>
  [...new Set([...message.matchAll(/\{(\w+)/g)].map((match) => match[1]))].sort();

describe('dictionnaires', () => {
  it('expose les trois langues, chacune avec sa route et son sens de lecture', () => {
    expect(SUPPORTED_LOCALES).toEqual(['fr-FR', 'en', 'zh-CN']);
    for (const locale of SUPPORTED_LOCALES) {
      expect(LOCALES[locale].dir).toBe('ltr');
      expect(routeToLocale(localeToRoute(locale))).toBe(locale);
    }
  });

  it.each(SUPPORTED_LOCALES)('%s : mêmes clés, mêmes variables, ICU valide', (locale) => {
    const dictionary = DICTIONARIES[locale];
    expect(Object.keys(dictionary).sort()).toEqual(Object.keys(reference).sort());
    const t = createTranslator(locale);
    for (const key of Object.keys(reference) as MessageKey[]) {
      expect(dictionary[key].trim(), key).not.toBe('');
      expect(placeholders(dictionary[key]), key).toEqual(placeholders(reference[key]));
      const values = Object.fromEntries(placeholders(dictionary[key]).map((name) => [name!, 2]));
      expect(t(key, values), key).not.toContain('{');
    }
  });
});

describe('traduction', () => {
  it('interpole et applique le pluriel ICU par langue', () => {
    expect(createTranslator('fr-FR')('common.page', { page: 2, pageCount: 5 })).toBe(
      'Page 2 sur 5',
    );
    expect(createTranslator('en')('catalog.results.count', { count: 1 })).toBe('1 result');
    expect(createTranslator('en')('catalog.results.count', { count: 2 })).toBe('2 results');
    expect(createTranslator('fr-FR')('catalog.results.count', { count: 0 })).toBe('0 résultat');
  });

  it('retombe sur fr-FR puis sur la clé brute', () => {
    const t = createTranslator('en', { 'nav.home': 'Home' });
    expect(t('nav.catalog')).toBe('Catalogue');
    expect(t('cle.inconnue' as MessageKey)).toBe('cle.inconnue');
  });

  it('ne lève pas quand une variable manque', () => {
    expect(createTranslator('fr-FR')('common.page')).toContain('{page}');
  });
});

describe('locales et formats', () => {
  it('suit Accept-Language, ignore q=0, retombe sur fr-FR', () => {
    expect(detectLocaleFromAcceptLanguage('en;q=0.8,zh-CN;q=0.9')).toBe('zh-CN');
    expect(detectLocaleFromAcceptLanguage('en;q=0,fr;q=0.5')).toBe('fr-FR');
    expect(detectLocaleFromAcceptLanguage('de')).toBe('fr-FR');
    expect(detectLocaleFromAcceptLanguage(null)).toBe('fr-FR');
    expect(isLocale('ar')).toBe(false);
  });

  it('formate selon les décimales ISO 4217 de la devise', () => {
    expect(formatMoney(123456, 'EUR', 'en')).toBe('€1,234.56');
    expect(formatMoney(1000, 'JPY', 'en')).toBe('¥1,000');
    expect(formatMoney(1000, 'KWD', 'en')).toContain('1.000');
    expect(() => formatMoney(1.5, 'EUR', 'en')).toThrow(TypeError);
    expect(formatNumber(1234567, 'fr-FR')).toMatch(/^1\s234\s567$/u);
  });

  it('fournit le contexte React', () => {
    const Probe = () => createElement('p', null, useI18n().t('nav.cart'));
    expect(
      renderToString(
        createElement(I18nProvider, { locale: 'zh-CN', children: createElement(Probe) }),
      ),
    ).toBe('<p>购物车</p>');
  });
});
