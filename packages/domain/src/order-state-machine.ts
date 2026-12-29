export const ORDER_STATUSES = [
  'draft',
  'pending_payment',
  'payment_processing',
  'payment_failed',
  'paid',
  'cancelled',
  'cancellation_requested',
  'awaiting_review',
  'confirmed',
  'processing',
  'partially_fulfilled',
  'shipped',
  'in_transit',
  'customs_action_required',
  'delivered',
  'disputed',
  'completed',
  'refund_pending',
  'partially_refunded',
  'refunded',
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export type OrderRole =
  | 'customer'
  | 'system'
  | 'admin'
  | 'compliance_manager'
  | 'order_manager'
  | 'logistics_operator'
  | 'finance_manager'
  | 'support_agent';

export interface OrderTransition {
  readonly id: string;
  readonly from: OrderStatus;
  readonly to: OrderStatus;
  readonly roles: readonly OrderRole[];
  /** `true` si le rang de statut peut diminuer (T10, T31b, T32, T35 et T36). */
  readonly allowsRankDecrease: boolean;
}

/** Source unique de vérité (cahier §10). La base ne contrôle que la liste des états. */
export const ORDER_TRANSITIONS: readonly OrderTransition[] = [
  {
    id: 'T01',
    from: 'draft',
    to: 'pending_payment',
    roles: ['customer', 'system'],
    allowsRankDecrease: false,
  },
  {
    id: 'T02',
    from: 'pending_payment',
    to: 'payment_processing',
    roles: ['system'],
    allowsRankDecrease: false,
  },
  {
    id: 'T03',
    from: 'payment_processing',
    to: 'paid',
    roles: ['system'],
    allowsRankDecrease: false,
  },
  {
    id: 'T04',
    from: 'pending_payment',
    to: 'payment_failed',
    roles: ['system'],
    allowsRankDecrease: false,
  },
  {
    id: 'T04b',
    from: 'payment_processing',
    to: 'payment_failed',
    roles: ['system'],
    allowsRankDecrease: false,
  },
  {
    id: 'T05',
    from: 'payment_failed',
    to: 'pending_payment',
    roles: ['customer'],
    allowsRankDecrease: false,
  },
  {
    id: 'T05b',
    from: 'pending_payment',
    to: 'cancelled',
    roles: ['customer', 'support_agent', 'order_manager'],
    allowsRankDecrease: false,
  },
  {
    id: 'T05c',
    from: 'payment_failed',
    to: 'cancelled',
    roles: ['customer', 'support_agent', 'order_manager'],
    allowsRankDecrease: false,
  },
  { id: 'T06', from: 'paid', to: 'awaiting_review', roles: ['system'], allowsRankDecrease: false },
  {
    id: 'T07',
    from: 'awaiting_review',
    to: 'confirmed',
    roles: ['compliance_manager', 'order_manager'],
    allowsRankDecrease: false,
  },
  {
    id: 'T08',
    from: 'awaiting_review',
    to: 'cancelled',
    roles: ['compliance_manager'],
    allowsRankDecrease: false,
  },
  {
    id: 'T09',
    from: 'confirmed',
    to: 'processing',
    roles: ['logistics_operator'],
    allowsRankDecrease: false,
  },
  {
    id: 'T10',
    from: 'confirmed',
    to: 'awaiting_review',
    roles: ['compliance_manager'],
    allowsRankDecrease: true,
  },
  {
    id: 'T11',
    from: 'processing',
    to: 'partially_fulfilled',
    roles: ['logistics_operator'],
    allowsRankDecrease: false,
  },
  {
    id: 'T12',
    from: 'processing',
    to: 'shipped',
    roles: ['logistics_operator'],
    allowsRankDecrease: false,
  },
  {
    id: 'T13',
    from: 'processing',
    to: 'cancelled',
    roles: ['order_manager'],
    allowsRankDecrease: false,
  },
  {
    id: 'T14',
    from: 'partially_fulfilled',
    to: 'shipped',
    roles: ['logistics_operator'],
    allowsRankDecrease: false,
  },
  {
    id: 'T15',
    from: 'partially_fulfilled',
    to: 'partially_fulfilled',
    roles: ['logistics_operator'],
    allowsRankDecrease: false,
  },
  { id: 'T16', from: 'shipped', to: 'in_transit', roles: ['system'], allowsRankDecrease: false },
  {
    id: 'T17',
    from: 'in_transit',
    to: 'customs_action_required',
    roles: ['system', 'logistics_operator'],
    allowsRankDecrease: false,
  },
  {
    id: 'T18',
    from: 'customs_action_required',
    to: 'in_transit',
    // Le transporteur lève aussi le blocage, par son message signé.
    roles: ['system', 'logistics_operator'],
    allowsRankDecrease: false,
  },
  { id: 'T19', from: 'in_transit', to: 'delivered', roles: ['system'], allowsRankDecrease: false },
  {
    id: 'T20',
    from: 'delivered',
    to: 'completed',
    roles: ['system', 'customer', 'support_agent'],
    allowsRankDecrease: false,
  },
  {
    id: 'T21',
    from: 'delivered',
    to: 'disputed',
    roles: ['customer', 'support_agent'],
    allowsRankDecrease: false,
  },
  {
    id: 'T22',
    from: 'disputed',
    to: 'completed',
    roles: ['support_agent'],
    allowsRankDecrease: false,
  },
  {
    id: 'T23',
    from: 'delivered',
    to: 'cancellation_requested',
    roles: ['customer'],
    allowsRankDecrease: false,
  },
  {
    id: 'T23b',
    from: 'completed',
    to: 'cancellation_requested',
    roles: ['customer'],
    allowsRankDecrease: false,
  },
  {
    id: 'T24',
    from: 'cancellation_requested',
    to: 'cancelled',
    roles: ['order_manager'],
    allowsRankDecrease: false,
  },
  {
    id: 'T25',
    from: 'cancellation_requested',
    to: 'delivered',
    roles: ['order_manager'],
    allowsRankDecrease: false,
  },
  {
    id: 'T25b',
    from: 'cancellation_requested',
    to: 'completed',
    roles: ['order_manager'],
    allowsRankDecrease: false,
  },
  {
    id: 'T26',
    from: 'cancelled',
    to: 'refund_pending',
    roles: ['finance_manager'],
    allowsRankDecrease: false,
  },
  {
    id: 'T27',
    from: 'paid',
    to: 'refund_pending',
    roles: ['finance_manager'],
    allowsRankDecrease: false,
  },
  {
    id: 'T27b',
    from: 'confirmed',
    to: 'refund_pending',
    roles: ['finance_manager'],
    allowsRankDecrease: false,
  },
  {
    id: 'T27c',
    from: 'processing',
    to: 'refund_pending',
    roles: ['finance_manager'],
    allowsRankDecrease: false,
  },
  {
    id: 'T28',
    from: 'refund_pending',
    to: 'partially_refunded',
    roles: ['system'],
    allowsRankDecrease: false,
  },
  {
    id: 'T29',
    from: 'refund_pending',
    to: 'refunded',
    roles: ['system'],
    allowsRankDecrease: false,
  },
  {
    id: 'T30',
    from: 'partially_refunded',
    to: 'refunded',
    roles: ['system'],
    allowsRankDecrease: false,
  },
  {
    id: 'T31',
    from: 'partially_refunded',
    to: 'refunded',
    roles: ['finance_manager'],
    allowsRankDecrease: false,
  },
  {
    id: 'T31b',
    from: 'refunded',
    to: 'partially_refunded',
    roles: ['finance_manager'],
    allowsRankDecrease: true,
  },
  {
    id: 'T32',
    from: 'refund_pending',
    to: 'cancelled',
    roles: ['finance_manager'],
    allowsRankDecrease: true,
  },
  {
    id: 'T33',
    from: 'delivered',
    to: 'completed',
    roles: ['support_agent'],
    allowsRankDecrease: false,
  },
  {
    id: 'T34',
    from: 'disputed',
    to: 'partially_refunded',
    roles: ['finance_manager'],
    allowsRankDecrease: false,
  },
  {
    id: 'T34b',
    from: 'disputed',
    to: 'refunded',
    roles: ['finance_manager'],
    allowsRankDecrease: false,
  },
  // Hors cahier §10 : le prestataire annule un remboursement déjà confirmé. La somme
  // reste due, la commande revient « à rembourser ».
  {
    id: 'T35',
    from: 'partially_refunded',
    to: 'refund_pending',
    roles: ['system'],
    allowsRankDecrease: true,
  },
  {
    id: 'T36',
    from: 'refunded',
    to: 'refund_pending',
    roles: ['system'],
    allowsRankDecrease: true,
  },
];

export function allowedTransitions(
  status: OrderStatus,
  role: OrderRole,
): readonly OrderTransition[] {
  return ORDER_TRANSITIONS.filter(
    (transition) => transition.from === status && transition.roles.includes(role),
  );
}

export function findTransition(id: string): OrderTransition {
  const transition = ORDER_TRANSITIONS.find((candidate) => candidate.id === id);
  if (!transition) throw new Error(`Transition inconnue: ${id}`);
  return transition;
}
