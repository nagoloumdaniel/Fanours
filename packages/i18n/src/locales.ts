/**
 * Ajouter une langue : une entrée ici, un dictionnaire dans messages/, et une
 * migration qui élargit la contrainte ck_user_locale.
 */
export const LOCALES = {
  'fr-FR': { route: 'fr', label: 'Français', short: 'FR', dir: 'ltr' },
  en: { route: 'en', label: 'English', short: 'EN', dir: 'ltr' },
  'zh-CN': { route: 'zh-cn', label: '简体中文', short: '中文', dir: 'ltr' },
} as const satisfies Record<
  string,
  { route: string; label: string; short: string; dir: 'ltr' | 'rtl' }
>;

export type Locale = keyof typeof LOCALES;

export const SUPPORTED_LOCALES = Object.keys(LOCALES) as [Locale, ...Locale[]];

export const DEFAULT_LOCALE: Locale = 'fr-FR';

export function isLocale(value: string): value is Locale {
  return Object.hasOwn(LOCALES, value);
}

export function localeToRoute(locale: Locale): string {
  return LOCALES[locale].route;
}

export function routeToLocale(route: string): Locale | null {
  return SUPPORTED_LOCALES.find((locale) => LOCALES[locale].route === route.toLowerCase()) ?? null;
}

/** Détection par Accept-Language uniquement : aucune redirection forcée par IP. */
export function detectLocaleFromAcceptLanguage(header: string | null): Locale {
  const tags = (header ?? '')
    .split(',')
    .map((part) => {
      const [tag = '', quality] = part.trim().split(';q=');
      return { language: tag.split('-')[0]?.toLowerCase(), quality: Number(quality ?? 1) };
    })
    .filter((entry) => entry.quality > 0)
    .sort((a, b) => b.quality - a.quality);

  for (const { language } of tags) {
    const match = SUPPORTED_LOCALES.find((locale) => locale.split('-')[0] === language);
    if (match !== undefined) return match;
  }
  return DEFAULT_LOCALE;
}
