// Contenu éditorial : adresses autorisées et texte structuré, sans HTML.

/** Premiers segments (après la langue) des pages privées : ni indexées ni redirigées. */
export const PRIVATE_SEGMENTS = [
  'account',
  'admin',
  'checkout',
  'commandes',
  'devis',
  'factures',
  'forgot-password',
  'login',
  'mfa',
  'notifications',
  'paiement',
  'panier',
  'register',
  'reset-password',
  'verify-email',
] as const;

export const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** Chemin du site : la langue d'abord, ni hôte, ni schéma, ni requête. */
export const SITE_PATH = /^\/(fr|en|zh-cn)(\/[A-Za-z0-9_-]+)*$/;

export const isPublicSitePath = (path: string): boolean =>
  SITE_PATH.test(path) &&
  !(PRIVATE_SEGMENTS as readonly string[]).includes(path.split('/')[2] ?? '');

/** Pages de l'application qu'une redirection ne doit pas détourner. */
const APP_PAGES = [
  'catalogue',
  'conditions',
  'confidentialite',
  'contact',
  'mentions-legales',
  'login',
  'register',
  'forgot-password',
  'reset-password',
  'mfa',
  'verify-email',
  'notifications',
  'devis',
  'factures',
  'paiement',
];

/** Une ancienne adresse de contenu ou de produit, jamais l'accueil ni une page de l'application. */
export function isRedirectSource(path: string): boolean {
  if (!isPublicSitePath(path)) return false;
  const [, , head, ...rest] = path.split('/');
  if (head === undefined || APP_PAGES.includes(head)) return false;
  return !((head === 'produits' || head === 'pages') && rest.length === 0);
}

/** Lien d'un texte éditorial : page du site, `https:` ou `mailto:`. Sinon `null`. */
export function safeHref(href: string): string | null {
  // Les espaces et `\` sont réinterprétés par les navigateurs : refusés d'emblée.
  if (/[\s\\]|\p{Cc}/u.test(href)) return null;
  if (/^\/(?!\/)/.test(href) || /^https:\/\/[^/]/i.test(href) || /^mailto:[^/]/i.test(href)) {
    return href;
  }
  return null;
}

export interface Inline {
  readonly text: string;
  readonly href?: string;
}
export type Block =
  | { readonly kind: 'heading' | 'paragraph'; readonly content: readonly Inline[] }
  | { readonly kind: 'list'; readonly items: readonly (readonly Inline[])[] };

function inline(source: string): Inline[] {
  const parts: Inline[] = [];
  let last = 0;
  for (const match of source.matchAll(/\[([^\][\n]{1,200})\]\(([^()\s]{1,500})\)/g)) {
    const href = safeHref(match[2]!);
    if (href === null) continue;
    if (match.index > last) parts.push({ text: source.slice(last, match.index) });
    parts.push({ text: match[1]!, href });
    last = match.index + match[0].length;
  }
  if (last < source.length) parts.push({ text: source.slice(last) });
  return parts;
}

/**
 * Trois formes seulement : `## Titre`, lignes `- …` et paragraphes séparés par une
 * ligne vide. Tout le reste est du texte, jamais du balisage.
 */
export function parseContent(body: string): Block[] {
  return body
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((chunk): Block => {
      if (chunk.startsWith('## ')) return { kind: 'heading', content: inline(chunk.slice(3)) };
      const lines = chunk.split('\n');
      if (lines.every((line) => line.startsWith('- '))) {
        return { kind: 'list', items: lines.map((line) => inline(line.slice(2))) };
      }
      return { kind: 'paragraph', content: inline(chunk) };
    });
}
