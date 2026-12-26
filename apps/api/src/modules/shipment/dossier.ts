// Dossier d'export : les valeurs viennent de la commande payée, jamais de la saisie.
import type { DispatchInput } from '@fanours/compliance';

export interface DossierLine {
  readonly orderLineId: string;
  readonly productId: string;
  readonly sku: string;
  readonly description: string;
  readonly quantity: number;
  /** Valeur payée de la ligne, remise déduite. */
  readonly valueMinor: number;
  readonly netWeightG: number;
  readonly hsCode: string | null;
  readonly origin: string | null;
}

export interface ParcelInput {
  readonly weightG: number;
  readonly lengthMm: number;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly items: readonly { readonly orderLineId: string; readonly quantity: number }[];
}

export interface Parcel extends ParcelInput {
  readonly number: number;
  readonly valueMinor: number;
}

/** Répartit un montant au prorata, sans unité perdue : le reste suit le cumul. */
function share(total: number, parts: readonly number[]): number[] {
  const whole = parts.reduce((sum, part) => sum + part, 0);
  let seen = 0;
  let given = 0;
  return parts.map((part) => {
    seen += part;
    const upTo = whole === 0 ? 0 : Number((BigInt(total) * BigInt(seen)) / BigInt(whole));
    const amount = upTo - given;
    given = upTo;
    return amount;
  });
}

/** Valeur réellement payée de chaque ligne : la remise de la commande est répartie. */
export function paidValues(lineTotals: readonly number[], discountMinor: number): number[] {
  const discounts = share(discountMinor, lineTotals);
  return lineTotals.map((total, index) => total - discounts[index]!);
}

/**
 * La valeur d'un colis découle de son contenu. Une quantité emballée en trop est
 * refusée ; une quantité manquante laisse un écart de valeur, que les contrôles bloquent.
 */
export function packParcels(
  lines: readonly DossierLine[],
  parcels: readonly ParcelInput[],
): Parcel[] | null {
  const packed = new Map<string, number>();
  const made: Parcel[] = [];
  for (const [index, parcel] of parcels.entries()) {
    let valueMinor = 0;
    for (const item of parcel.items) {
      const line = lines.find((candidate) => candidate.orderLineId === item.orderLineId);
      const before = packed.get(item.orderLineId) ?? 0;
      const after = before + item.quantity;
      if (!line || after > line.quantity) return null;
      packed.set(item.orderLineId, after);
      const upTo = (quantity: number) =>
        Number((BigInt(line.valueMinor) * BigInt(quantity)) / BigInt(line.quantity));
      valueMinor += upTo(after) - upTo(before);
    }
    made.push({ ...parcel, number: index + 1, valueMinor });
  }
  return made;
}

export function dispatchInput(
  lines: readonly DossierLine[],
  parcels: readonly Parcel[],
  rules: Pick<
    DispatchInput,
    'thresholdMinor' | 'requiredDocuments' | 'providedDocuments' | 'prohibitedProductIds'
  >,
): DispatchInput {
  return {
    lines,
    packages: parcels.map((parcel) => ({
      id: String(parcel.number),
      valueMinor: parcel.valueMinor,
      weightG: parcel.weightG,
    })),
    ...rules,
  };
}
