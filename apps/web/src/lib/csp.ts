/**
 * Politique de sécurité des pages. Aucun script en ligne sans le nonce de la
 * requête. Les attributs `style` restent permis : React en pose pour les valeurs
 * calculées, et aucun nonce ne peut les couvrir.
 */
export function contentSecurityPolicy(
  nonce: string,
  { dev = false, https = false }: { dev?: boolean; https?: boolean } = {},
): string {
  return [
    "default-src 'self'",
    // En développement seulement, React évalue du code pour ses traces d'erreur.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    dev ? "style-src 'self' 'unsafe-inline'" : `style-src 'self' 'nonce-${nonce}'`,
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "manifest-src 'self'",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(https ? ['upgrade-insecure-requests'] : []),
  ].join('; ');
}
