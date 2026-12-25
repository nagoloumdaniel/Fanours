import { LOCALES, SUPPORTED_LOCALES, type Locale } from '@fanours/i18n';
import { pathFor } from './locale';

/** Lue à chaque requête, côté serveur seulement. */
export const siteUrl = (): string =>
  (process.env['APP_BASE_URL'] || 'https://fanours.nagoloum.dev').replace(/\/+$/, '');

export const urlOf = (locale: Locale, path = ''): string => `${siteUrl()}${pathFor(locale, path)}`;

/** Canonique et équivalents par langue d'une page qui a le même chemin partout. */
export function alternatesOf(locale: Locale, path: string) {
  return {
    canonical: urlOf(locale, path),
    languages: {
      ...Object.fromEntries(
        SUPPORTED_LOCALES.map((other) => [LOCALES[other].route, urlOf(other, path)]),
      ),
      'x-default': urlOf('fr-FR', path),
    },
  };
}

export const OG_IMAGE = { url: '/icons/og.png', width: 1200, height: 630, alt: 'Fanours' };

export function websiteJsonLd(locale: Locale, description: string) {
  const site = siteUrl();
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${site}/#organization`,
        name: 'Fanours',
        url: site,
        logo: `${site}/icons/icon-512.png`,
      },
      {
        '@type': 'WebSite',
        '@id': `${site}/#website`,
        name: 'Fanours',
        url: urlOf(locale),
        description,
        inLanguage: locale,
        publisher: { '@id': `${site}/#organization` },
        potentialAction: {
          '@type': 'SearchAction',
          target: `${urlOf(locale, 'catalogue')}?q={search_term_string}`,
          'query-input': 'required name=search_term_string',
        },
      },
    ],
  };
}
