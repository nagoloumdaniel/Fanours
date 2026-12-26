// Prévenir l'acheteur : notification et e-mail, écrits dans la transaction du fait métier.
import { OPTIONAL_NOTIFICATIONS, type NotificationType } from '@fanours/domain';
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

export async function notify(
  tx: Transaction,
  order: NotifiedOrder,
  type: NotificationType,
  /** Deux écritures du même fait portent la même clé : la seconde est ignorée. */
  key: string,
  amountMinor: number,
): Promise<void> {
  const { locale, contactEmail } = order.snapshot as { locale: string; contactEmail: string };
  const off = new Set<string>();
  if (OPTIONAL_NOTIFICATIONS.includes(type)) {
    const rows = await tx
      .select({ channel: notificationPreference.channel })
      .from(notificationPreference)
      .where(
        and(
          eq(notificationPreference.userId, order.userId),
          eq(notificationPreference.type, type),
          eq(notificationPreference.enabled, false),
        ),
      );
    for (const row of rows) off.add(row.channel);
  }
  const payload = {
    orderId: order.id,
    orderNumber: order.number,
    amountMinor,
    currency: order.currency,
  };
  if (!off.has('in_app')) {
    await tx
      .insert(notification)
      .values({ userId: order.userId, type, payload, locale, dedupeKey: key })
      .onConflictDoNothing();
  }
  if (!off.has('email')) {
    await tx
      .insert(emailDelivery)
      .values({
        userId: order.userId,
        templateKey: type,
        templateVersion: EMAIL_TEMPLATE_VERSION,
        toEmail: contactEmail,
        locale,
        payload,
        idempotencyKey: key,
      })
      .onConflictDoNothing();
  }
}

/** E-mail hors commande : un lien vers une page du compte, sans donnée métier. */
export async function emailUser(
  tx: Transaction,
  userId: string,
  templateKey: string,
  key: string,
  payload: { readonly path: string; readonly reference?: string },
): Promise<void> {
  const [found] = await tx
    .select({ email: user.email, locale: user.locale })
    .from(user)
    .where(eq(user.id, userId));
  if (!found) return;
  await tx
    .insert(emailDelivery)
    .values({
      userId,
      templateKey,
      templateVersion: EMAIL_TEMPLATE_VERSION,
      toEmail: found.email,
      locale: found.locale,
      payload,
      idempotencyKey: key,
    })
    .onConflictDoNothing();
}
