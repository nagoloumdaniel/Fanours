import type { CurrencyCode } from './currency.js';
import { safeAmount, toMinorUnits } from './money.js';

export interface PriceTier {
  readonly minQty: number;
  readonly maxQty: number | null;
  readonly unitAmountMinor: number;
}

/** Règle négociée. Un seul des deux champs de valeur est renseigné. */
export interface CustomerRule {
  /** Une règle de groupe cède devant toute règle propre au client. */
  readonly group?: boolean;
  readonly priority: number;
  readonly minQty: number;
  readonly unitAmountMinor?: number | null;
  readonly discountBps?: number | null;
}

export interface UnitPrice {
  readonly unitAmountMinor: number;
  readonly source: 'tier' | 'customer_rule';
  readonly tier: PriceTier;
}

/** `NUMERIC(18,4)` de la base vers des unités mineures, sans passer par un flottant. */
export function numericToMinor(value: string, currency: CurrencyCode): number {
  return toMinorUnits(value.includes('.') ? value.replace(/\.?0+$/, '') : value, currency);
}

export function findTier(tiers: readonly PriceTier[], quantity: number): PriceTier | null {
  return (
    tiers.find((t) => quantity >= t.minQty && (t.maxQty === null || quantity <= t.maxQty)) ?? null
  );
}

function ruleAmount(rule: CustomerRule, tierAmount: number): number {
  if (rule.unitAmountMinor != null) return rule.unitAmountMinor;
  const kept = BigInt(10_000 - (rule.discountBps ?? 0));
  // Arrondi au plus proche, en entiers.
  return safeAmount(Number((BigInt(tierAmount) * kept + 5_000n) / 10_000n));
}

/**
 * La règle la plus prioritaire (puis au seuil le plus haut) s'applique, jamais au
 * détriment du client : le palier public reste retenu s'il est moins cher.
 */
export function resolveUnitPrice(
  tiers: readonly PriceTier[],
  quantity: number,
  rules: readonly CustomerRule[] = [],
): UnitPrice | null {
  const tier = findTier(tiers, quantity);
  if (tier === null) return null;
  const [rule] = rules
    .filter((r) => quantity >= r.minQty)
    .sort(
      (a, b) =>
        Number(a.group ?? false) - Number(b.group ?? false) ||
        a.priority - b.priority ||
        b.minQty - a.minQty,
    );
  if (rule !== undefined) {
    const amount = ruleAmount(rule, tier.unitAmountMinor);
    if (amount < tier.unitAmountMinor) {
      return { unitAmountMinor: amount, source: 'customer_rule', tier };
    }
  }
  return { unitAmountMinor: tier.unitAmountMinor, source: 'tier', tier };
}
