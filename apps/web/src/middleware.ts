import {
  DICTIONARIES,
  detectLocaleFromAcceptLanguage,
  localeToRoute,
  routeToLocale,
} from '@fanours/i18n';
import { NextResponse, type NextRequest } from 'next/server';
import { pageRetryAfter, visitorOf } from './lib/visitor-limit';

/** Ajoute la langue du navigateur aux adresses qui n'en ont pas. Jamais d'après l'IP. */
export function middleware(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl;
  const routed = routeToLocale(pathname.split('/')[1] ?? '');
  const locale = routed ?? detectLocaleFromAcceptLanguage(request.headers.get('accept-language'));

  // Next retire ses en-têtes de préchargement avant le middleware : seul `fetch` se reconnaît.
  const retryAfter = pageRetryAfter(
    visitorOf(request.headers.get('x-forwarded-for')),
    request.headers.get('sec-fetch-dest') === 'empty',
  );
  if (retryAfter > 0) {
    return new NextResponse(DICTIONARIES[locale]['error.rate_limited'], {
      status: 429,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'retry-after': String(retryAfter) },
    });
  }
  if (routed !== null) return NextResponse.next();

  const url = request.nextUrl.clone();
  url.pathname = `/${localeToRoute(locale)}${pathname === '/' ? '' : pathname}`;
  return NextResponse.redirect(url);
}

export const config = { matcher: ['/((?!api|_next|.*\\..*).*)'] };
