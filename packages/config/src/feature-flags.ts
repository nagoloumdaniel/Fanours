export const FLAG_KEYS = [
  'checkout_new_flow',
  'catalogue_facets_v2',
  'mfa_passkeys',
  'pwa_offline_catalogue',
] as const;

export type FlagKey = (typeof FLAG_KEYS)[number];

export interface FlagContext {
  readonly flags: Readonly<Record<string, boolean>>;
  readonly subjectId: string;
  readonly env: string;
}

/** FNV-1a : répartition stable d'un sujet, prête pour un déploiement progressif. */
export function hashToBucket(value: string, buckets: number): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % buckets;
}

export function evaluateFlag(context: FlagContext, key: FlagKey): boolean {
  return context.flags[key] === true;
}
