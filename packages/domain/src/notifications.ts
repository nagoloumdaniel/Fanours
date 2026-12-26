// Catalogue des déclencheurs (cahier §14.2). `event` renvoie au rang de l'événement
// dans ce paragraphe, de 1 à 15.

export type NotificationChannel = 'in_app' | 'email';
/** Seul `service` peut être coupé par son destinataire ; aucun envoi promotionnel n'existe. */
export type NotificationCategory = 'transactional' | 'security' | 'internal' | 'service';

interface Trigger {
  readonly event: number;
  readonly category: NotificationCategory;
  readonly channels: readonly NotificationChannel[];
}

const BOTH = ['in_app', 'email'] as const;
const trigger = (
  event: number,
  category: NotificationCategory = 'transactional',
  channels: readonly NotificationChannel[] = BOTH,
): Trigger => ({ event, category, channels });
/** Envoyé par le courrier d'authentification, sans passer par le centre de notifications. */
const account = (event: number) => trigger(event, 'security', ['email']);

export const TRIGGERS = {
  email_verification: account(1),
  password_changed: account(2),
  email_changed: account(2),
  mfa_changed: account(2),
  business_submitted: trigger(3),
  business_approved: trigger(3),
  business_rejected: trigger(3),
  business_needs_information: trigger(3),
  business_suspended: trigger(3),
  quote_received: trigger(4),
  quote_sent: trigger(4),
  quote_reply: trigger(4),
  quote_accepted: trigger(4),
  quote_rejected: trigger(4),
  quote_expired: trigger(4),
  order_created: trigger(5),
  payment_succeeded: trigger(6),
  payment_failed: trigger(6),
  order_expired: trigger(6, 'service'),
  order_confirmed: trigger(7),
  order_processing: trigger(8),
  shipment_dispatched: trigger(8),
  shipment_updated: trigger(8, 'service'),
  shipment_delayed: trigger(8),
  shipment_action_required: trigger(8),
  shipment_delivered: trigger(9),
  invoice_available: trigger(10),
  credit_note_available: trigger(10),
  refund_initiated: trigger(11),
  refund_succeeded: trigger(11),
  return_updated: trigger(12),
  dispute_updated: trigger(13),
  support_reply: trigger(13),
  stock_low: trigger(14, 'internal'),
  integration_error: trigger(15, 'internal'),
} as const satisfies Record<string, Trigger>;

export type TriggerId = keyof typeof TRIGGERS;

/** Ce que le cahier demande et qu'aucune source ne permet de déclencher aujourd'hui. */
export const NOT_WIRED = ['unusual_login', 'payment_disputed', 'push', 'sms'] as const;

export const NOTIFICATION_CHANNELS = BOTH;

/** Déclencheurs visibles dans le centre de notifications. */
export const NOTIFICATION_TYPES = (Object.keys(TRIGGERS) as TriggerId[]).filter((id) =>
  (TRIGGERS[id].channels as readonly string[]).includes('in_app'),
) as [NotificationType, ...NotificationType[]];

export type NotificationType = Exclude<
  TriggerId,
  'email_verification' | 'password_changed' | 'email_changed' | 'mfa_changed'
>;

/** Les autres suivent la commande, le compte ou la sécurité : ils ne se coupent pas. */
export const OPTIONAL_NOTIFICATIONS: readonly NotificationType[] = NOTIFICATION_TYPES.filter(
  (id) => TRIGGERS[id].category === 'service',
);

/** Au-delà, une commande payée en attente de confirmation n'est plus protégée. */
export const PROCESSING_HOLD_SECONDS = 7 * 24 * 60 * 60;
/** Une commande échouée se relance pendant ce délai, aux prix figés. */
export const RETRY_WINDOW_SECONDS = 24 * 60 * 60;
