// Estimation des frais d'import d'un envoi entier. Entiers d'unités mineures seulement.
import {
  CERTAINTY_LEVELS,
  resolveRule,
  type Certainty,
  type RuleAlert,
  type RuleTarget,
  type RuleType,
  type TradeRule,
  type TradeRuleVersion,
} from './rules.js';

export type QuoteReason =
  | 'country_unknown'
  | 'country_quote_only'
  | 'country_blocked'
  | 'incoterm_not_enabled'
  | 'currency_not_enabled'
  | 'tax_id_required'
  | 'product_restricted'
  | 'product_prohibited'
  | 'license_required'
  | 'rule_missing'
  | 'rule_expired'
  | 'rule_not_validated'
  | 'hs_code_missing'
  | 'data_missing';

const BLOCKING: readonly QuoteReason[] = [
  'country_blocked',
  'product_restricted',
  'product_prohibited',
];

export interface AssessLine extends RuleTarget {
  readonly restricted: boolean;
  readonly goodsMinor: number;
  readonly quantity: number;
}

export interface AssessInput {
  readonly date: Date;
  readonly currency: string;
  /** `null` : pays absent de la table, donc sur devis. */
  readonly country: {
    readonly salesStatus: 'open' | 'quote_only' | 'blocked';
    readonly requiredRuleTypes: readonly RuleType[];
    readonly incoterms?: readonly string[];
    /** Vide : aucune limite de devise. */
    readonly currencies?: readonly string[];
    readonly requiredDocuments?: readonly string[];
    readonly taxIdRequired?: boolean;
  } | null;
  /** Absent : aucun Incoterm n'est encore proposé (simple estimation). */
  readonly incoterm?: string | null;
  readonly salesMode?: string | null;
  readonly lines: readonly AssessLine[];
  readonly shippingMinor: number | null;
  readonly insuranceMinor: number | null;
  /** Règles du pays de destination seulement. */
  readonly rules: readonly TradeRule[];
}

export interface AssessComponent {
  readonly ruleType: RuleType;
  readonly ruleId: string;
  readonly versionId: string;
  readonly certainty: Certainty;
  /** `null` : montant inconnu, à confirmer. */
  readonly amountMinor: number | null;
  readonly lowMinor: number | null;
  readonly highMinor: number | null;
  readonly source: { url: string; authority: string; consultedAt: string } | null;
}

export interface Assessment {
  readonly status: 'confirmed' | 'quote_only' | 'blocked';
  readonly certainty: Certainty;
  readonly reasons: readonly QuoteReason[];
  readonly components: readonly AssessComponent[];
  /** Renseigné seulement quand le statut est `confirmed`. */
  readonly totalMinor: number | null;
  /** Fourchette indicative : `null` dès qu'un composant manque. */
  readonly lowMinor: number | null;
  readonly highMinor: number | null;
  readonly documents: readonly string[];
  /** Avertissements saisis par la conformité, sans effet sur le montant. */
  readonly warnings: readonly string[];
  readonly alerts: readonly RuleAlert[];
}

interface Group {
  readonly rule: TradeRule;
  readonly version: TradeRuleVersion;
  readonly lines: Set<number>;
}

const MONETARY: readonly RuleType[] = ['duty', 'flat_fee', 'brokerage', 'vat'];
const OPTIONAL_TYPES: readonly RuleType[] = [
  'flat_fee',
  'brokerage',
  'prohibition',
  'license',
  'documentation',
  'warning',
];

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
const weakest = (values: readonly Certainty[]): Certainty =>
  CERTAINTY_LEVELS[Math.max(0, ...values.map((v) => CERTAINTY_LEVELS.indexOf(v)))] ?? 'incomplete';

/** Points de base, arrondi au plus proche. */
const share = (baseMinor: number, bps: number) =>
  Number((BigInt(baseMinor) * BigInt(bps) + 5_000n) / 10_000n);

export function assessImport(input: AssessInput): Assessment {
  const reasons = new Set<QuoteReason>();
  const alerts = new Map<string, RuleAlert>();
  const documents = new Set<string>(input.country?.requiredDocuments);
  const warnings = new Set<string>();
  const groups = new Map<string, Group>();
  let incomplete = false;

  if (input.country === null) reasons.add('country_unknown');
  else if (input.country.salesStatus !== 'open') {
    reasons.add(input.country.salesStatus === 'blocked' ? 'country_blocked' : 'country_quote_only');
  }
  const required = input.country?.requiredRuleTypes ?? ['vat', 'duty'];
  const { incoterms, currencies, taxIdRequired } = input.country ?? {};
  if (input.incoterm && incoterms && !incoterms.includes(input.incoterm)) {
    reasons.add('incoterm_not_enabled');
  }
  if (currencies?.length && !currencies.includes(input.currency)) {
    reasons.add('currency_not_enabled');
  }
  // Aucun identifiant fiscal d'acheteur n'est encore recueilli : devis.
  if (taxIdRequired) reasons.add('tax_id_required');

  input.lines.forEach((line, index) => {
    if (line.restricted) reasons.add('product_restricted');
    for (const type of new Set<RuleType>([...required, ...OPTIONAL_TYPES])) {
      const target = { ...line, salesMode: input.salesMode, incoterm: input.incoterm };
      const found = resolveRule(input.rules, type, target, input.date);
      for (const alert of found.alerts) alerts.set(`${alert.ruleId}:${alert.kind}`, alert);
      if (found.hsCodeMissing) reasons.add('hs_code_missing');
      if (found.expired) {
        reasons.add('rule_expired');
        incomplete = true;
      } else if (!found.rule || !found.version) {
        if (required.includes(type)) {
          reasons.add('rule_missing');
          incomplete = true;
        }
      } else if (type === 'prohibition') reasons.add('product_prohibited');
      else if (type === 'license') reasons.add('license_required');
      else if (type === 'documentation' || type === 'warning') {
        const list = type === 'warning' ? warnings : documents;
        if (found.version.note) list.add(found.version.note);
      } else {
        const group = groups.get(found.version.id) ?? {
          rule: found.rule,
          version: found.version,
          lines: new Set<number>(),
        };
        group.lines.add(index);
        groups.set(found.version.id, group);
      }
    }
  });

  const goods = input.lines.map((line) => line.goodsMinor);
  const orderGoods = sum(goods);
  // Droits dus par ligne, pour les bases « droits compris ». `null` : inconnus.
  const dutyByLine: (number | null)[] = input.lines.map(() => 0);
  const components: AssessComponent[] = [];
  const ordered = [...groups.values()].sort(
    (a, b) => MONETARY.indexOf(a.rule.ruleType) - MONETARY.indexOf(b.rule.ruleType),
  );

  for (const { rule, version, lines } of ordered) {
    const members = [...lines];
    const groupGoods = sum(members.map((i) => goods[i]!));
    const amounts = compute(version, {
      goods: groupGoods,
      orderGoods,
      quantity: sum(members.map((i) => input.lines[i]!.quantity)),
      base: taxableBase(version, groupGoods),
    });
    if (rule.ruleType === 'duty') {
      let left = amounts?.amount ?? 0;
      members.forEach((i, position) => {
        const part =
          position === members.length - 1 || groupGoods === 0
            ? left
            : Math.floor(((amounts?.amount ?? 0) * goods[i]!) / groupGoods);
        left -= part;
        dutyByLine[i] = amounts === null ? null : part;
      });
    }
    if (version.certainty !== 'validated') reasons.add('rule_not_validated');
    if (amounts === null) {
      reasons.add('data_missing');
      incomplete = true;
    }
    components.push({
      ruleType: rule.ruleType,
      ruleId: rule.id,
      versionId: version.id,
      certainty: amounts === null ? 'incomplete' : version.certainty,
      amountMinor: amounts?.amount ?? null,
      lowMinor: amounts?.low ?? null,
      highMinor: amounts?.high ?? null,
      source: version.sourceUrl
        ? {
            url: version.sourceUrl,
            authority: version.sourceAuthority!,
            consultedAt: version.sourceConsultedAt!,
          }
        : null,
    });
  }

  /** `null` quand une donnée manque : jamais de zéro supposé. */
  function taxableBase(version: TradeRuleVersion, groupGoods: number): number | null {
    if (version.taxableBase === 'goods') return groupGoods;
    // Le transport de l'envoi se répartit au prorata de la valeur.
    const prorata = (amount: number) =>
      groupGoods === orderGoods ? amount : Math.round((amount * groupGoods) / orderGoods);
    if (input.shippingMinor === null) return null;
    const shipped = groupGoods + prorata(input.shippingMinor);
    if (version.taxableBase === 'goods_shipping') return shipped;
    if (version.taxableBase === 'goods_shipping_insurance') {
      return input.insuranceMinor === null ? null : shipped + prorata(input.insuranceMinor);
    }
    const members = [...(groups.get(version.id)?.lines ?? [])];
    const duties = members.map((i) => dutyByLine[i] ?? null);
    return duties.includes(null) ? null : shipped + sum(duties as number[]);
  }

  function compute(
    version: TradeRuleVersion,
    facts: { goods: number; orderGoods: number; quantity: number; base: number | null },
  ) {
    const sameCurrency = version.currency === input.currency;
    if (version.thresholdMinor !== null) {
      if (!sameCurrency) return null;
      // Seuil jugé sur l'envoi entier : un panier découpé en lignes n'y échappe pas.
      if (facts.orderGoods <= version.thresholdMinor) return { amount: 0, low: 0, high: 0 };
    }
    const exact = (amount: number) => ({ amount, low: amount, high: amount });
    if (version.calculationMode === 'percentage') {
      if (facts.base === null || version.rateBps === null) return null;
      return {
        amount: share(facts.base, version.rateBps),
        low: share(facts.base, version.rateLowBps ?? version.rateBps),
        high: share(facts.base, version.rateHighBps ?? version.rateBps),
      };
    }
    if (version.amountMinor === null || !sameCurrency) return null;
    if (version.calculationMode === 'flat_amount') return exact(version.amountMinor);
    if (version.calculationMode === 'per_unit') {
      return exact(version.amountMinor * facts.quantity);
    }
    return null;
  }

  const blocked = [...reasons].some((reason) => BLOCKING.includes(reason));
  const status = blocked ? 'blocked' : reasons.size > 0 ? 'quote_only' : 'confirmed';
  const total = (pick: (c: AssessComponent) => number | null) => {
    const values = components.map(pick);
    return blocked || incomplete || input.country === null || values.includes(null)
      ? null
      : sum(values as number[]);
  };

  return {
    status,
    certainty:
      status === 'confirmed'
        ? 'validated'
        : incomplete || components.length === 0
          ? 'incomplete'
          : weakest(components.map((c) => c.certainty)),
    reasons: [...reasons],
    components,
    totalMinor: status === 'confirmed' ? total((c) => c.amountMinor) : null,
    lowMinor: total((c) => c.lowMinor),
    highMinor: total((c) => c.highMinor),
    documents: [...documents],
    warnings: [...warnings],
    alerts: [...alerts.values()],
  };
}
