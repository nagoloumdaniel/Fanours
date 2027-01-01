// Seul le site peut appeler l'API : chaque appel porte le secret partagé.
import { NextResponse, type NextRequest } from 'next/server';
import { visitorOf } from './visitor-limit';

/** Lu à chaque appel, côté serveur seulement : jamais envoyé au navigateur. */
export function proxyHeaders(clientIp?: string): Record<string, string> {
  const secret = process.env['API_PROXY_SECRET'];
  return {
    ...(secret ? { 'x-proxy-secret': secret } : {}),
    ...(clientIp ? { 'x-client-ip': clientIp } : {}),
  };
}

/** Sondes et métriques : utiles à l'hébergeur de l'API, pas au public. */
// Insensible à la casse, comme les routes de l'API.
const HIDDEN = /^\/(readyz|v1\/metrics)\/?$/i;

export function apiRewrite(request: NextRequest): NextResponse {
  const path = request.nextUrl.pathname.slice('/api'.length);
  if (HIDDEN.test(path)) return new NextResponse(null, { status: 404 });

  const target = new URL(process.env['API_URL'] ?? 'http://127.0.0.1:4000');
  // `pathname` ne change jamais d'hôte, même avec « //autre.example ».
  target.pathname = path;
  target.search = request.nextUrl.search;

  const headers = new Headers(request.headers);
  // Ce que le visiteur a envoyé sous ces noms ne passe jamais.
  headers.delete('x-proxy-secret');
  headers.delete('x-client-ip');
  headers.delete('x-web-key');
  const ip = visitorOf(request.headers.get('x-forwarded-for'));
  for (const [name, value] of Object.entries(proxyHeaders(ip))) headers.set(name, value);
  return NextResponse.rewrite(target, { request: { headers } });
}
