// Contrôles avant remise au transporteur (cahier §11.9). Ils détectent et bloquent :
// ils ne proposent jamais de valeur, de catégorie ni de découpage de colis.
export interface DispatchInput {
  readonly lines: readonly {
    readonly productId: string;
    /** Valeur réellement payée pour la ligne. */
    readonly valueMinor: number;
    readonly netWeightG: number;
    /** Code confirmé par un humain ; `null` sinon. */
    readonly hsCode: string | null;
    readonly origin: string | null;
  }[];
  readonly packages: readonly {
    readonly id: string;
    readonly valueMinor: number;
    readonly weightG: number;
  }[];
  /** Seuil d'exonération de la règle appliquée ; `null` : aucun. */
  readonly thresholdMinor: number | null;
  readonly requiredDocuments: readonly string[];
  readonly providedDocuments: readonly string[];
  readonly prohibitedProductIds: readonly string[];
}

export interface DispatchFinding {
  readonly code:
    | 'value_mismatch'
    | 'weight_incoherent'
    | 'split_shipment_suspected'
    | 'missing_required_document'
    | 'hs_not_confirmed'
    | 'origin_missing'
    | 'prohibited_product';
  readonly severity: 'blocker' | 'warning';
  readonly relatedIds: readonly string[];
}

const total = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0);

export function runDispatchChecks(input: DispatchInput): DispatchFinding[] {
  const { lines, packages, thresholdMinor } = input;
  const findings: DispatchFinding[] = [];
  const add = (
    code: DispatchFinding['code'],
    relatedIds: readonly string[],
    severity: DispatchFinding['severity'] = 'blocker',
  ) => findings.push({ code, severity, relatedIds });
  const products = (keep: (line: DispatchInput['lines'][number]) => boolean) =>
    lines.filter(keep).map((line) => line.productId);

  const paid = total(lines.map((line) => line.valueMinor));
  const parcels = packages.map((p) => p.id);
  if (total(packages.map((p) => p.valueMinor)) !== paid) add('value_mismatch', parcels);
  if (total(packages.map((p) => p.weightG)) < total(lines.map((line) => line.netWeightG))) {
    add('weight_incoherent', parcels);
  }
  if (
    thresholdMinor !== null &&
    packages.length > 1 &&
    paid > thresholdMinor &&
    packages.every((p) => p.valueMinor <= thresholdMinor)
  ) {
    add('split_shipment_suspected', parcels);
  }
  const missing = input.requiredDocuments.filter((d) => !input.providedDocuments.includes(d));
  if (missing.length > 0) add('missing_required_document', missing);
  const unclassified = products((line) => line.hsCode === null);
  if (unclassified.length > 0) add('hs_not_confirmed', unclassified);
  const unknown = products((line) => line.origin === null);
  if (unknown.length > 0) add('origin_missing', unknown, 'warning');
  const banned = products((line) => input.prohibitedProductIds.includes(line.productId));
  if (banned.length > 0) add('prohibited_product', banned);
  return findings;
}

export class DispatchBlockedError extends Error {
  constructor(readonly findings: readonly DispatchFinding[]) {
    super('dispatch_blocked');
    this.name = 'DispatchBlockedError';
  }
}

/** Point d'appel unique avant toute remise au transporteur. */
export function assertDispatchable(input: DispatchInput): void {
  const blockers = runDispatchChecks(input).filter((f) => f.severity === 'blocker');
  if (blockers.length > 0) throw new DispatchBlockedError(blockers);
}
