// Prévenir : centre de notifications et e-mail, écrits dans la transaction du fait métier.
// Les canaux et le droit de les couper viennent du catalogue (`TRIGGERS`).
import { OPTIONAL_NOTIFICATIONS, TRIGGERS, type TriggerId } from '@fanours/domain';
import { and, eq } from 'drizzle-orm';
import type { Transaction } from './client.js';
import { user } from './schema.js';
import { emailDelivery, notification, notificationPreference } from './schema-commerce.js';

export const EMAIL_TEMPLATE_VERSION = 1;

/** Ce que porte la commande et que les messages reprennent. */
export interface NotifiedOrder {
  readonly id: string;
  readonly userId: string;
  readonly number: string;
  readonly currency: string;
  readonly snapshot: unknown;
}

interface Message {
  readonly userId: string;
  readonly type: TriggerId;
  /** Deux écritures du même fait portent la même clé : la seconde est ignorée. */
  readonly key: string;
  readonly to: string;
  readonly locale: string;
  readonly payload: Record<string, unknown>;
}

async function deliver(tx: Transaction, message: Message): Promise<void> {
  const { userId, type, key, to, locale, payload } = message;
  const off = new Set<string>();
  if ((OPTIONAL_NOTIFICATIONS as readonly TriggerId[]).includes(type)) {
    const rows = await tx
      .select({ channel: notificationPreference.channel })
      .from(notificationPreference)
      .where(
        and(
          eq(notificationPreference.userId, userId),
          eq(notificationPreference.type, type),
          eq(notificationPreference.enabled, false),
        ),
      );
    for (const row of rows) off.add(row.channel);
  }
  const channels = TRIGGERS[type].channels.filter((channel) => !off.has(channel));
  if (channels.includes('in_app')) {
    await tx
      .insert(notification)
      .values({ userId, type, payload, locale, dedupeKey: key })
      .onConflictDoNothing();
  }
  if (channels.includes('email')) {
    await tx
      .insert(emailDelivery)
      .values({
        userId,
        templateKey: type,
        templateVersion: EMAIL_TEMPLATE_VERSION,
        toEmail: to,
        locale,
        payload,
        idempotencyKey: key,
      })
      .onConflictDoNothing();
  }
}

export async function notify(
  tx: Transaction,
  order: NotifiedOrder,
  type: TriggerId,
  key: string,
  amountMinor: number,
): Promise<void> {
  const { locale, contactEmail } = order.snapshot as { locale: string; contactEmail: string };
  await deliver(tx, {
    userId: order.userId,
    type,
    key,
    to: contactEmail,
    locale,
    payload: {
      path: `commandes/${order.id}`,
      reference: order.number,
      orderId: order.id,
      orderNumber: order.number,
      amountMinor,
      currency: order.currency,
    },
  });
}

/** Message hors montant : un lien vers une page authentifiée et une référence. */
export async function emailUser(
  tx: Transaction,
  userId: string,
  type: TriggerId,
  key: string,
  payload: { readonly path: string; readonly reference?: string },
): Promise<void> {
  const [found] = await tx
    .select({ email: user.email, locale: user.locale })
    .from(user)
    .where(eq(user.id, userId));
  if (!found) return;
  await deliver(tx, { userId, type, key, to: found.email, locale: found.locale, payload });
}
