// Les règles douanières sont des données : ce module ne choisit que laquelle s'applique.
export const CERTAINTY_LEVELS = [
  'validated',
  'estimated',
  'specialist_review',
  'incomplete',
] as const;
export type Certainty = (typeof CERTAINTY_LEVELS)[number];

export const RULE_TYPES = [
  'vat',
  'duty',
  'flat_fee',
  'brokerage',
  'prohibition',
  'license',
  'documentation',
  'warning',
] as const;
export type RuleType = (typeof RULE_TYPES)[number];

export const RULE_SCOPES = ['global', 'category', 'hs_prefix', 'product'] as const;
export type RuleScope = (typeof RULE_SCOPES)[number];

export const CALCULATION_MODES = [
  'percentage',
  'flat_amount',
  'per_unit',
  'deferred_to_carrier',
  'none',
] as const;

export const TAXABLE_BASES = [
  'goods',
  'goods_shipping',
  'goods_shipping_insurance',
  'goods_shipping_duty',
] as const;

export interface TradeRuleVersion {
  readonly id: string;
  readonly versionNo: number;
  readonly validFrom: Date;
  readonly validTo: Date | null;
  readonly calculationMode: (typeof CALCULATION_MODES)[number];
  readonly taxableBase: (typeof TAXABLE_BASES)[number];
  readonly rateBps: number | null;
  readonly rateLowBps: number | null;
  readonly rateHighBps: number | null;
  /** Unités mineures de `currency`. */
  readonly amountMinor: number | null;
  readonly thresholdMinor: number | null;
  readonly currency: string | null;
  readonly certainty: Certainty;
  readonly note: string | null;
  readonly reviewDueAt: Date | null;
  /** Source officielle, conservée avec chaque estimation. */
  readonly sourceUrl?: string;
  readonly sourceAuthority?: string;
  readonly sourceConsultedAt?: string;
}

export interface TradeRule {
  readonly id: string;
  readonly key: string;
  readonly scope: RuleScope;
  readonly categoryId: string | null;
  readonly productId: string | null;
  readonly hsPrefix: string | null;
  readonly ruleType: RuleType;
  readonly priority: number;
  readonly isActive: boolean;
  /** `null` : tous les canaux, tous les Incoterms. */
  readonly salesMode?: string | null;
  readonly incoterm?: string | null;
  readonly versions: readonly TradeRuleVersion[];
}

export interface RuleTarget {
  readonly productId: string;
  readonly salesMode?: string | null | undefined;
  readonly incoterm?: string | null | undefined;
  /** La catégorie du produit puis son parent. */
  readonly categoryIds: readonly string[];
  /** Code HS validé par la conformité, jamais un code proposé. */
  readonly hsCode: string | null;
}

export interface RuleAlert {
  readonly ruleId: string;
  readonly kind: 'expired_rule' | 'review_due';
  readonly severity: 'warning' | 'blocker';
}

export interface Resolution {
  readonly rule: TradeRule | null;
  readonly version: TradeRuleVersion | null;
  readonly expired: boolean;
  /** Une règle par code HS existe, mais le code du produit n'est pas validé. */
  readonly hsCodeMissing: boolean;
  readonly alerts: readonly RuleAlert[];
}

const inForce = (version: TradeRuleVersion, date: Date) =>
  version.validFrom <= date && (version.validTo === null || version.validTo > date);
const ended = (version: TradeRuleVersion, date: Date) =>
  version.validTo !== null && version.validTo <= date;

export function expiredAlert(rule: TradeRule): RuleAlert {
  const blocking = rule.ruleType === 'prohibition' || rule.ruleType === 'license';
  return { ruleId: rule.id, kind: 'expired_rule', severity: blocking ? 'blocker' : 'warning' };
}

function matches(rule: TradeRule, target: RuleTarget): boolean {
  // Une condition ne s'applique que si la demande la remplit : sinon la règle est écartée.
  if (rule.salesMode && rule.salesMode !== target.salesMode) return false;
  if (rule.incoterm && rule.incoterm !== target.incoterm) return false;
  if (rule.scope === 'product') return rule.productId === target.productId;
  if (rule.scope === 'category') return target.categoryIds.includes(rule.categoryId ?? '');
  if (rule.scope === 'hs_prefix') {
    return rule.hsPrefix !== null && (target.hsCode?.startsWith(rule.hsPrefix) ?? false);
  }
  return true;
}

const rank = (rule: TradeRule) => RULE_SCOPES.indexOf(rule.scope);
const conditions = (rule: TradeRule) => Number(!!rule.salesMode) + Number(!!rule.incoterm);
const since = (rule: TradeRule, date: Date) =>
  rule.versions.find((v) => inForce(v, date))?.validFrom.getTime() ?? 0;

/**
 * La règle la plus précise gagne. Si elle n'a que des versions terminées, on
 * alerte et on ne retombe PAS sur une règle plus générale.
 */
export function resolveRule(
  rules: readonly TradeRule[],
  ruleType: RuleType,
  target: RuleTarget,
  date: Date,
): Resolution {
  const active = rules.filter((rule) => rule.isActive && rule.ruleType === ruleType);
  const hsCodeMissing = target.hsCode === null && active.some((r) => r.scope === 'hs_prefix');
  const candidates = active
    .filter((rule) => matches(rule, target))
    .sort(
      (a, b) =>
        rank(b) - rank(a) ||
        (b.hsPrefix?.length ?? 0) - (a.hsPrefix?.length ?? 0) ||
        b.priority - a.priority ||
        conditions(b) - conditions(a) ||
        Number(b.versions.some((v) => inForce(v, date))) -
          Number(a.versions.some((v) => inForce(v, date))) ||
        since(b, date) - since(a, date) ||
        a.id.localeCompare(b.id),
    );

  const none = { rule: null, version: null, expired: false, hsCodeMissing, alerts: [] };
  for (const rule of candidates) {
    const version = rule.versions.find((v) => inForce(v, date));
    if (version) {
      const late = version.reviewDueAt !== null && version.reviewDueAt <= date;
      const alerts: RuleAlert[] = late
        ? [{ ruleId: rule.id, kind: 'review_due', severity: 'warning' }]
        : [];
      return { ...none, rule, version, alerts };
    }
    if (rule.versions.some((v) => ended(v, date))) {
      return { ...none, rule, expired: true, alerts: [expiredAlert(rule)] };
    }
  }
  return none;
}
