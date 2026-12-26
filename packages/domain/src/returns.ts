/** Étapes d'une demande de retour (cahier §12.4). */
export const RETURN_STATUSES = [
  'requested',
  'authorized',
  'rejected',
  'in_transit',
  'received',
  'inspected',
  'refunded',
  'replaced',
  'closed',
] as const;

export type ReturnStatus = (typeof RETURN_STATUSES)[number];

export const RETURN_TRANSITIONS: Readonly<Record<ReturnStatus, readonly ReturnStatus[]>> = {
  requested: ['authorized', 'rejected'],
  authorized: ['in_transit', 'received', 'rejected'],
  rejected: [],
  in_transit: ['received'],
  received: ['inspected'],
  inspected: ['refunded', 'replaced', 'rejected'],
  refunded: ['closed'],
  replaced: ['closed'],
  closed: [],
};

export const DISPUTE_CATEGORIES = [
  'delay',
  'missing_item',
  'damage',
  'non_conformity',
  'payment',
  'customs',
  'return',
  'other',
] as const;

export const SUPPORT_TEAMS = ['finance', 'logistics', 'compliance'] as const;

export type DisputeCategory = (typeof DISPUTE_CATEGORIES)[number];
export type SupportTeam = (typeof SUPPORT_TEAMS)[number];
