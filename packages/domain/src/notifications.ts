export const NOTIFICATION_TYPES = [
  'payment_succeeded',
  'payment_failed',
  'refund_succeeded',
  'order_expired',
  'shipment_dispatched',
  'shipment_action_required',
  'shipment_delivered',
] as const;

export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const NOTIFICATION_CHANNELS = ['in_app', 'email'] as const;

/** Les autres suivent l'exécution de la commande : elles ne se coupent pas. */
export const OPTIONAL_NOTIFICATIONS: readonly NotificationType[] = ['order_expired'];

/** Au-delà, une commande payée en attente de confirmation n'est plus protégée. */
export const PROCESSING_HOLD_SECONDS = 7 * 24 * 60 * 60;
/** Une commande échouée se relance pendant ce délai, aux prix figés. */
export const RETRY_WINDOW_SECONDS = 24 * 60 * 60;
