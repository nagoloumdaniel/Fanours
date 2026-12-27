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

interface Minimum {
  readonly moq: number;
  readonly orderMultiple: number;
}
/** Valeurs propres d'une variante ; `null` = celle du produit. */
interface Own {
  readonly moq: number | null;
  readonly orderMultiple: number | null;
}
const INHERITED: Own = { moq: null, orderMultiple: null };
/** Champs reçus : absents, ils ne changent rien. */
interface Next {
  readonly moq?: number | null | undefined;
  readonly orderMultiple?: number | null | undefined;
}

/**
 * Le minimum enregistré et la première quantité réellement commandable : changer
 * l'un ou l'autre demande une seconde personne, comme un prix.
 */
function minimum(base: Minimum, own: Own): string {
  const moq = own.moq ?? base.moq;
  const multiple = own.orderMultiple ?? base.orderMultiple;
  return `${moq}:${Math.ceil(moq / multiple) * multiple}`;
}

const sameModes = (modes: readonly string[]) => [...new Set(modes)].sort().join();

async function lockProduct(tx: Transaction, productId: string) {
  const [item] = await tx.select().from(product).where(eq(product.id, productId)).for('update');
  return item;
}

async function onSale(tx: Transaction, productId: string) {
  const item = await lockProduct(tx, productId);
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
  input: Readonly<Record<string, unknown>> &
    Next & { readonly salesModes?: readonly string[] | undefined },
): Promise<void> {
  const item = await onSale(tx, productId);
  if (item && CUSTOMS_FIELDS.some((f) => input[f] !== undefined && input[f] !== item[f])) {
    throw new ApiError('approval_required');
  }
  const { moq, orderMultiple, salesModes } = input;
  if (moq === undefined && orderMultiple === undefined && salesModes === undefined) return;
  const current = await lockProduct(tx, productId);
  if (!current) return;
  // Ouvrir la vente au détail ramène le minimum à une unité.
  if (salesModes && sameModes(salesModes) !== sameModes(current.salesModes)) {
    throw new ApiError('approval_required');
  }
  const next = {
    moq: input.moq ?? current.moq,
    orderMultiple: input.orderMultiple ?? current.orderMultiple,
  };
  const variants = await tx
    .select()
    .from(productVariant)
    .where(eq(productVariant.productId, productId));
  // Une variante qui hérite d'une des deux valeurs voit aussi son minimum changer.
  if ([INHERITED, ...variants].some((own) => minimum(current, own) !== minimum(next, own))) {
    throw new ApiError('approval_required');
  }
}

/** Une variante neuve ne fixe pas seule un minimum différent de celui du produit. */
export async function assertFreeNewVariant(
  tx: Transaction,
  productId: string,
  input: Next,
): Promise<void> {
  const item = await lockProduct(tx, productId);
  const own = { moq: input.moq ?? null, orderMultiple: input.orderMultiple ?? null };
  if (item && minimum(item, INHERITED) !== minimum(item, own)) {
    throw new ApiError('approval_required');
  }
}

export async function assertFreeVariantChange(
  tx: Transaction,
  productId: string,
  variantId: string,
  input: { readonly weightG?: number | null | undefined } & Next,
): Promise<void> {
  const item = await lockProduct(tx, productId);
  const [variant] = await tx
    .select()
    .from(productVariant)
    .where(and(eq(productVariant.id, variantId), eq(productVariant.productId, productId)));
  if (!item || !variant) return;
  const next = {
    moq: input.moq === undefined ? variant.moq : input.moq,
    orderMultiple: input.orderMultiple === undefined ? variant.orderMultiple : input.orderMultiple,
  };
  if (minimum(item, variant) !== minimum(item, next)) throw new ApiError('approval_required');
  if (
    input.weightG !== undefined &&
    variant.weightG !== input.weightG &&
    (await onSale(tx, productId))
  ) {
    throw new ApiError('approval_required');
  }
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
