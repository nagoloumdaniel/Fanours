import { detectLocaleFromAcceptLanguage, localeToRoute, routeToLocale } from '@fanours/i18n';
import { NextResponse, type NextRequest } from 'next/server';

/** Ajoute la langue du navigateur aux adresses qui n'en ont pas. Jamais d'après l'IP. */
export function middleware(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl;
  if (routeToLocale(pathname.split('/')[1] ?? '') !== null) return NextResponse.next();

  const locale = detectLocaleFromAcceptLanguage(request.headers.get('accept-language'));
  const url = request.nextUrl.clone();
  url.pathname = `/${localeToRoute(locale)}${pathname === '/' ? '' : pathname}`;
  return NextResponse.redirect(url);
}

export const config = { matcher: ['/((?!api|_next|.*\\..*).*)'] };
