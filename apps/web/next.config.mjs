// En .mjs : un fichier .ts exigerait TypeScript dans l'image de production.

// L'API reste sur la même origine que le site (cookie de session, CSRF) : le middleware
// relaie /api/*, car une réécriture déclarée ici ne sait pas ajouter d'en-tête.

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  // Les pages à jeton ne transmettent jamais leur adresse.
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
];

// La CSP, avec son nonce par requête, est posée par le middleware.
/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  devIndicators: false,
  // ESLint tourne à part avec la configuration racine.
  eslint: { ignoreDuringBuilds: true },
  // Le relais /api passe par le middleware, qui tronque à 10 Mo : un justificatif de
  // 10 Mo doit arriver entier, et l'API refuse elle-même ce qui dépasse.
  experimental: { middlewareClientMaxBodySize: '11mb' },
  headers: () =>
    Promise.resolve([
      { source: '/:path*', headers: securityHeaders },
      // Le navigateur doit revoir le service worker à chaque visite.
      { source: '/sw.js', headers: [{ key: 'Cache-Control', value: 'no-cache' }] },
      // L'espace d'équipe n'est gardé nulle part.
      { source: '/:locale/admin/:path*', headers: [{ key: 'Cache-Control', value: 'no-store' }] },
      { source: '/:locale/admin', headers: [{ key: 'Cache-Control', value: 'no-store' }] },
      {
        source: '/:locale/(account|mfa|mfa/setup|verify-email|reset-password)',
        headers: [{ key: 'Cache-Control', value: 'no-store' }],
      },
    ]),
};

export default nextConfig;
