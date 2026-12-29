// Pages de paiement abandonnées : une page restée ouverte pourrait encore débiter.
import { and, eq } from 'drizzle-orm';
import { payment, type Database, type Transaction } from '@fanours/db';
import type { PaymentProvider } from './provider.js';

/**
 * Ferme les pages des essais abandonnés d'une commande. Vrai si l'une a déjà
 * abouti : aucun autre débit ne doit s'ouvrir. Lève si le prestataire ne répond pas.
 */
export async function closeAbandonedPages(
  db: Database | Transaction,
  provider: PaymentProvider,
  orderId: string,
): Promise<boolean> {
  const rows = await db
    .select({ reference: payment.providerPaymentId })
    .from(payment)
    .where(
      and(
        eq(payment.orderId, orderId),
        eq(payment.provider, provider.name),
        eq(payment.status, 'expired'),
      ),
    );
  let paid = false;
  for (const { reference } of rows) {
    if (reference !== null && (await provider.close(reference)) === 'paid') paid = true;
  }
  return paid;
}
