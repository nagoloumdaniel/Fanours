import type { NotificationType } from '@fanours/domain';
// Formes renvoyées par l'API. Les montants sont des entiers d'unités mineures.
import type { DisputeCategory, ReturnStatus, ShipmentStatus } from '@fanours/domain';

export type SalesMode = 'wholesale' | 'retail';

export interface Category {
  readonly id: string;
  readonly parentId: string | null;
  readonly name: string;
  readonly slug: string;
  readonly description: string;
  readonly imageKey: string | null;
}

export interface Slide {
  readonly id: string;
  readonly title: string;
  readonly ctaLabel: string;
  readonly linkPath: string;
  readonly imageKey: string;
}

export interface SearchItem {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly moq: number;
  readonly inStock: boolean;
  readonly channel: SalesMode;
  readonly unitAmountMinor: number | null;
  readonly currency: string;
  readonly imageKey: string | null;
}

export interface SearchResult {
  readonly items: readonly SearchItem[];
  readonly nextCursor: string | null;
  readonly total: number;
  readonly facets: {
    readonly categories: readonly { slug: string; name: string; count: number }[];
    readonly salesModes: readonly { value: SalesMode; count: number }[];
  };
}

export interface Variant {
  readonly id: string;
  readonly sku: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly moq: number | null;
  readonly orderMultiple: number | null;
  readonly inStock: boolean;
}

export interface Product {
  readonly id: string;
  readonly sku: string;
  readonly name: string;
  readonly shortDesc: string;
  readonly description: string;
  readonly seoTitle: string | null;
  readonly seoDesc: string | null;
  readonly salesModes: readonly SalesMode[];
  readonly moq: number;
  readonly orderMultiple: number;
  readonly originCountry: string;
  readonly grossWeightG: number;
  readonly dimensionsMm: { length: number; width: number; height: number };
  readonly prepDelayDays: { min: number; max: number };
  readonly slugs: Readonly<Partial<Record<'fr-FR' | 'en' | 'zh-CN', string>>>;
  readonly variants: readonly Variant[];
  readonly media: readonly { storageKey: string; alt: string }[];
  readonly related: readonly { slug: string; name: string }[];
}

export interface Tier {
  readonly variantId: string | null;
  readonly channel: SalesMode;
  readonly minQty: number;
  readonly maxQty: number | null;
  readonly unitAmountMinor: number;
}

export interface PriceQuote {
  readonly allowed: boolean;
  readonly reason: string | null;
  readonly nextValidQuantity: number;
  readonly currency: string;
  readonly unitAmountMinor: number | null;
  readonly totalAmountMinor: number | null;
  readonly display: { currency: string; totalMinor: number } | null;
}

export interface ImportEstimate {
  readonly status: 'confirmed' | 'quote_only' | 'blocked';
  readonly certainty: string;
  readonly components: readonly {
    type: string;
    certainty: string;
    amountMinor: number | null;
    lowMinor: number | null;
    highMinor: number | null;
  }[];
  readonly totalMinor: number | null;
  readonly documents: readonly string[];
  readonly warnings: readonly string[];
}

export interface CartLine {
  readonly id: string;
  readonly variantId: string;
  readonly sku: string;
  readonly slug: string;
  readonly name: string;
  readonly quantity: number;
  readonly unitAmountMinor: number | null;
  readonly totalAmountMinor: number | null;
  readonly moq: number;
  readonly orderMultiple: number;
  readonly issue: string | null;
  readonly priceChanged: boolean;
}

export interface Cart {
  readonly currency: string;
  readonly lines: readonly CartLine[];
  readonly subtotalMinor: number;
  readonly display: { currency: string; subtotalMinor: number } | null;
  readonly checkoutReady: boolean;
  readonly notices: readonly ('quantity_adjusted' | 'merged')[];
}

export interface Address {
  readonly recipient: string;
  readonly company: string | null;
  readonly line1: string;
  readonly line2: string | null;
  readonly postalCode: string | null;
  readonly city: string;
  readonly region: string | null;
  readonly country: string;
  readonly phone: string;
}

export interface SavedAddress extends Address {
  readonly id: string;
  readonly kind: 'shipping' | 'billing';
  readonly isDefault: boolean;
}

export interface Charge {
  readonly type: string;
  readonly certainty: string;
  readonly amountMinor: number | null;
  readonly lowMinor: number | null;
  readonly highMinor: number | null;
}

export interface CheckoutQuote {
  readonly status: 'orderable' | 'quote_only' | 'blocked';
  readonly reasons: readonly string[];
  readonly currency: string;
  readonly subtotalMinor: number;
  readonly discountMinor: number;
  readonly coupon: 'applied' | 'invalid' | null;
  readonly shipping: {
    amountMinor: number;
    incoterm: 'DAP' | 'DDP';
    minDays: number;
    maxDays: number;
  } | null;
  readonly charges: readonly Charge[];
  readonly chargesCollectedMinor: number;
  readonly dueOnDeliveryMinor: number;
  readonly totalMinor: number | null;
  readonly display: { currency: string; totalMinor: number } | null;
  readonly documents: readonly string[];
  readonly warnings: readonly string[];
}

export type OrderStatus = string;

export interface OrderSummary {
  readonly id: string;
  readonly number: string;
  readonly status: OrderStatus;
  readonly currency: string;
  readonly totalMinor: number;
  readonly createdAt: string;
}

export interface OrderDetail extends OrderSummary {
  readonly incoterm: string;
  readonly lines: readonly {
    sku: string;
    name: string;
    quantity: number;
    unitAmountMinor: number;
    totalAmountMinor: number;
  }[];
  readonly subtotalMinor: number;
  readonly discountMinor: number;
  readonly shippingMinor: number;
  readonly chargesCollectedMinor: number;
  readonly dueOnDeliveryMinor: number;
  readonly delivery: { minDays: number; maxDays: number };
  readonly documents: readonly string[];
  readonly shippingAddress: Address;
  readonly billingAddress: Address;
  readonly holdExpiresAt: string;
}

export interface QuoteRequest {
  readonly id: string;
  readonly number: string;
  readonly status: QuoteStatus;
  readonly country: string;
  readonly createdAt: string;
  readonly items: number;
}

export type QuoteStatus =
  | 'submitted'
  | 'sent'
  | 'negotiating'
  | 'expired'
  | 'rejected'
  | 'converted'
  | 'closed';

export interface QuoteOffer {
  readonly revisionNo: number;
  readonly validUntil: string;
  readonly reason: string;
  readonly currency: string;
  readonly lines: readonly {
    readonly variantId: string;
    readonly sku: string;
    readonly name: string;
    readonly quantity: number;
    readonly unitAmountMinor: number;
    readonly totalAmountMinor: number;
  }[];
  readonly subtotalMinor: number;
  readonly shippingMinor: number;
  readonly incoterm: string;
  readonly minDays: number;
  readonly maxDays: number;
  readonly chargesCollectedMinor: number;
  readonly dueOnDeliveryMinor: number;
  readonly totalMinor: number;
  readonly paymentTerms: string;
  readonly documents: readonly string[];
  readonly warnings: readonly string[];
}

export interface QuoteDetail {
  readonly id: string;
  readonly orderId: string | null;
  readonly number: string;
  readonly status: QuoteStatus;
  readonly country: string;
  readonly createdAt: string;
  readonly note: string | null;
  readonly requested: readonly {
    readonly variantId: string;
    readonly name: string;
    readonly quantity: number;
  }[];
  readonly revisions: readonly QuoteOffer[];
  readonly messages: readonly {
    readonly body: string;
    readonly fromTeam: boolean;
    readonly at: string;
  }[];
}

export interface PaymentState {
  readonly orderId: string;
  readonly orderNumber: string;
  readonly orderStatus: string;
  readonly currency: string;
  readonly totalMinor: number;
  readonly refundedMinor: number;
  readonly sandbox: boolean;
  readonly testMode: boolean;
  readonly payable: boolean;
  readonly retryable: boolean;
  readonly payment: { readonly id: string; readonly status: string } | null;
}

export interface SandboxPayment {
  readonly id: string;
  readonly orderId: string;
  readonly orderNumber: string;
  readonly status: string;
  readonly currency: string;
  readonly amountMinor: number;
}

export interface Invoice {
  readonly id: string;
  readonly number: string;
  readonly type: 'receipt' | 'credit_note';
  readonly orderId: string;
  readonly orderNumber: string;
  readonly currency: string;
  readonly totalMinor: number;
  readonly issuedAt: string;
}

export interface Notice {
  readonly id: string;
  readonly type: NotificationType;
  readonly path: string;
  readonly reference: string;
  readonly amountMinor: number | null;
  readonly currency: string | null;
  readonly read: boolean;
  readonly createdAt: string;
}

export interface Preference {
  readonly type: Notice['type'];
  readonly channel: 'in_app' | 'email';
  readonly enabled: boolean;
  readonly locked: boolean;
}

export interface BusinessAccount {
  readonly id: string;
  readonly legalName: string;
  readonly tradeName: string | null;
  readonly country: string;
  readonly address: string;
  readonly taxId: string | null;
  readonly phone: string;
  readonly contactRole: string;
  readonly status: 'pending' | 'approved' | 'rejected' | 'suspended';
  readonly reviewNote: string | null;
  readonly infoRequested: boolean;
  readonly updatedAt: string;
  readonly documents: readonly {
    id: string;
    kind: 'company_registration' | 'tax_certificate' | 'import_license' | 'power_of_attorney';
    fileName: string;
  }[];
}

export interface TrackedShipment {
  readonly carrier: string;
  readonly trackingNumber: string;
  readonly status: ShipmentStatus;
  readonly sandbox: boolean;
  readonly estimatedFrom: string;
  readonly estimatedTo: string;
  readonly events: readonly {
    readonly status: ShipmentStatus;
    readonly at: string;
    readonly location: string | null;
  }[];
}

export interface OrderLineRef {
  readonly orderLineId: string;
  readonly sku: string;
  readonly name: string;
  readonly quantity: number;
}

export interface ReturnRequest {
  readonly id: string;
  readonly orderId: string;
  readonly status: ReturnStatus;
  readonly reason: string;
  readonly note: string | null;
  readonly createdAt: string;
  readonly items: readonly { readonly orderLineId: string; readonly quantity: number }[];
}

export interface Dispute {
  readonly id: string;
  readonly category: DisputeCategory;
  readonly status: 'open' | 'escalated' | 'closed';
  readonly closingReason: string | null;
  readonly createdAt: string;
  readonly messages: readonly {
    readonly fromBuyer: boolean;
    readonly body: string;
    readonly at: string;
  }[];
}

export interface Aftersales {
  readonly lines: readonly OrderLineRef[];
  readonly returns: readonly ReturnRequest[];
  readonly disputes: readonly Dispute[];
}
