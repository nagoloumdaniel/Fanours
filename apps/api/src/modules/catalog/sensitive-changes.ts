import {
  priceTier,
  product,
  productCompliance,
  productVariant,
  type Transaction,
} from '@fanours/db';
import { and, eq, isNull } from 'drizzle-orm';
import { ApiError } from '../../common/errors.js';

// Ce qui fixe les droits de douane et le coût du transport d'un produit.
const CUSTOMS_FIELDS = [
  'hsCode',
  'categoryId',
  'netWeightG',
  'grossWeightG',
  'originCountry',
] as const;

async function onSale(tx: Transaction, productId: string) {
  const [item] = await tx.select().from(product).where(eq(product.id, productId)).for('update');
  if (!item) return null;
  const [tier] = await tx
    .select({ id: priceTier.id })
    .from(priceTier)
    .where(eq(priceTier.productId, productId))
    .limit(1);
  return item.status === 'published' || tier ? item : null;
}

/** Une personne seule ne change pas ces champs sur un produit publié ou tarifé. */
export async function assertFreeProductChange(
  tx: Transaction,
  productId: string,
  input: Readonly<Record<string, unknown>>,
): Promise<void> {
  const item = await onSale(tx, productId);
  if (item && CUSTOMS_FIELDS.some((f) => input[f] !== undefined && input[f] !== item[f])) {
    throw new ApiError('approval_required');
  }
}

export async function assertFreeVariantChange(
  tx: Transaction,
  productId: string,
  variantId: string,
  input: { readonly weightG?: number | null | undefined },
): Promise<void> {
  if (input.weightG === undefined || !(await onSale(tx, productId))) return;
  const [variant] = await tx
    .select({ weightG: productVariant.weightG })
    .from(productVariant)
    .where(and(eq(productVariant.id, variantId), eq(productVariant.productId, productId)));
  if (variant && variant.weightG !== input.weightG) throw new ApiError('approval_required');
}

/** Saisir ou ajouter reste libre ; remplacer un code validé ou lever une restriction, non. */
export async function assertFreeSheetChange(
  tx: Transaction,
  productId: string,
  input: {
    readonly hsCodeValidated: string | null;
    readonly originCountry: string;
    readonly restrictedCountries: readonly string[];
  },
): Promise<void> {
  const [current] = await tx
    .select()
    .from(productCompliance)
    .where(and(eq(productCompliance.productId, productId), isNull(productCompliance.variantId)))
    .for('update');
  if (!current) return;
  if (
    (current.hsCodeValidated !== null && current.hsCodeValidated !== input.hsCodeValidated) ||
    current.originCountry !== input.originCountry ||
    current.restrictedCountries.some((code) => !input.restrictedCountries.includes(code))
  ) {
    throw new ApiError('approval_required');
  }
}
