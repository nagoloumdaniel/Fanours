export const SALES_MODES = ['wholesale', 'retail'] as const;
export type SalesMode = (typeof SALES_MODES)[number];

export interface PurchaseRulesInput {
  readonly salesModes: readonly SalesMode[];
  readonly requestedMode: SalesMode;
  readonly moq: number;
  readonly orderMultiple: number;
  readonly variantMoq?: number | null;
  readonly variantOrderMultiple?: number | null;
  readonly quantity: number;
}

export type PurchaseRefusal =
  | 'invalid_quantity'
  | 'sales_mode_disabled'
  | 'below_moq'
  | 'not_a_multiple';

export interface PurchaseRules {
  readonly allowed: boolean;
  readonly reason: PurchaseRefusal | null;
  /** Minimum et incrément appliqués (ceux de la variante priment). */
  readonly moq: number;
  readonly orderMultiple: number;
  /** Plus petite quantité valide supérieure ou égale à la demande. */
  readonly nextValidQuantity: number;
}

/**
 * Les quantités valides sont les multiples de l'incrément à partir du MOQ.
 * Le détail (retail) n'impose ni MOQ ni incrément : ils décrivent l'achat en gros.
 */
export function resolvePurchaseRules(input: PurchaseRulesInput): PurchaseRules {
  const wholesale = input.requestedMode === 'wholesale';
  const moq = wholesale ? (input.variantMoq ?? input.moq) : 1;
  const orderMultiple = wholesale ? (input.variantOrderMultiple ?? input.orderMultiple) : 1;
  const { quantity } = input;
  const nextValidQuantity =
    Math.ceil(Math.max(moq, Number.isFinite(quantity) ? quantity : moq) / orderMultiple) *
    orderMultiple;

  let reason: PurchaseRefusal | null = null;
  if (!input.salesModes.includes(input.requestedMode)) reason = 'sales_mode_disabled';
  else if (!Number.isSafeInteger(quantity) || quantity <= 0) reason = 'invalid_quantity';
  else if (quantity < moq) reason = 'below_moq';
  else if (quantity % orderMultiple !== 0) reason = 'not_a_multiple';

  return { allowed: reason === null, reason, moq, orderMultiple, nextValidQuantity };
}

/** Bornes d'un panier : au-delà, c'est un devis. */
export const MAX_CART_LINES = 50;
export const MAX_LINE_QUANTITY = 100_000;
/** Une commande en attente de paiement garde son stock ce temps-là. */
export const ORDER_HOLD_SECONDS = 60 * 60;
/** Commandes non payées simultanées : un compte ne bloque pas tout le stock. */
export const MAX_PENDING_ORDERS = 3;

/** Ce qu'un compte peut retenir au total dans ses commandes non payées. */
export const MAX_HELD_UNITS = 10_000;
/** Plafond de valeur par devise, en unités mineures (ordre de grandeur de 20 000 EUR). */
export const MAX_HELD_VALUE_MINOR: Readonly<Record<string, number>> = {
  EUR: 2_000_000,
  USD: 2_000_000,
  XAF: 13_000_000,
  XOF: 13_000_000,
  JPY: 3_500_000,
  CNY: 16_000_000,
};
/** Après une commande expirée, pas de nouvelle commande pendant ce délai. */
export const EXPIRY_COOLDOWN_SECONDS = 60 * 60;
/** Paiements échoués (refus, expiration) et annulations en 24 h avant le blocage du compte. */
export const MAX_ABANDONED_ORDERS = 5;
export const ABANDON_WINDOW_SECONDS = 24 * 60 * 60;

export interface HeldAmount {
  readonly currency: string;
  readonly totalMinor: number;
}

/** Les devises s'additionnent en fraction de leur plafond : en changer n'ouvre rien. */
export function exceedsHeldCaps(units: number, amounts: readonly HeldAmount[]): boolean {
  const share = amounts.reduce(
    (used, { currency, totalMinor }) =>
      used + totalMinor / (MAX_HELD_VALUE_MINOR[currency] ?? MAX_HELD_VALUE_MINOR['EUR']!),
    0,
  );
  return units > MAX_HELD_UNITS || share > 1;
}
