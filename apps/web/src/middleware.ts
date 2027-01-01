import {
  DICTIONARIES,
  detectLocaleFromAcceptLanguage,
  localeToRoute,
  routeToLocale,
} from '@fanours/i18n';
import { NextResponse, type NextRequest } from 'next/server';
import { contentSecurityPolicy } from './lib/csp';
import { isPrivatePath } from './lib/private-routes';
import { apiRewrite } from './lib/proxy';
import { redirectFor } from './lib/redirects';
import { pageRetryAfter, visitorOf } from './lib/visitor-limit';

/** Ajoute la langue du navigateur aux adresses qui n'en ont pas. Jamais d'après l'IP. */
export async function middleware(request: NextRequest): Promise<NextResponse> {
  const { pathname } = request.nextUrl;
  if (pathname.startsWith('/api/')) return apiRewrite(request);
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
  if (routed !== null) {
    const target = await redirectFor(pathname);
    if (target === null) return page(request, pathname);
    const moved = request.nextUrl.clone();
    moved.pathname = target;
    return NextResponse.redirect(moved, 301);
  }

  const url = request.nextUrl.clone();
  url.pathname = `/${localeToRoute(locale)}${pathname === '/' ? '' : pathname}`;
  return NextResponse.redirect(url);
}

/** Un nonce par requête : Next le lit dans l'en-tête et le pose sur ses propres scripts. */
function page(request: NextRequest, pathname: string): NextResponse {
  const nonce = btoa(crypto.randomUUID());
  const policy = contentSecurityPolicy(nonce, {
    dev: process.env.NODE_ENV === 'development',
    https: (request.headers.get('x-forwarded-proto') ?? request.nextUrl.protocol).startsWith(
      'https',
    ),
  });
  const headers = new Headers(request.headers);
  headers.set('x-nonce', nonce);
  headers.set('content-security-policy', policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('Content-Security-Policy', policy);
  // Avant le lancement, aucune page n'est indexée (textes légaux et catalogue incomplets).
  if (isPrivatePath(pathname) || process.env['SITE_NOINDEX'] === 'true') {
    response.headers.set('X-Robots-Tag', 'noindex, nofollow');
  }
  return response;
}

export const config = { matcher: ['/((?!api|_next|.*\\..*).*)', '/api/:path*'] };
