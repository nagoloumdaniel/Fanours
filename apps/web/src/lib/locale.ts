import { localeToRoute, routeToLocale, type Locale } from '@fanours/i18n';
import { notFound } from 'next/navigation';

export interface LocaleParams {
  readonly params: Promise<{ locale: string }>;
}

export async function localeOf(params: LocaleParams['params']): Promise<Locale> {
  return routeToLocale((await params).locale) ?? notFound();
}

export function pathFor(locale: Locale, path = ''): string {
  return `/${localeToRoute(locale)}${path === '' ? '' : `/${path}`}`;
}

/** Même page dans une autre langue. */
export function switchLocale(pathname: string, target: Locale): string {
  const segments = pathname.split('/').filter(Boolean);
  if (routeToLocale(segments[0] ?? '') !== null) segments.shift();
  return pathFor(target, segments.join('/'));
}
