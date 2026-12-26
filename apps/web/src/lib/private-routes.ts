/** Premiers segments (après la langue) des pages privées : ni indexées ni mises en cache. */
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

export const isPrivatePath = (pathname: string): boolean =>
  (PRIVATE_SEGMENTS as readonly string[]).includes(pathname.split('/')[2] ?? '');
