import { eq } from 'drizzle-orm';
import { orderLine, type Database, type orders, type Transaction } from '@fanours/db';
import { numericToMinor } from '@fanours/pricing';
import type { ComplianceService } from '../compliance/compliance.service.js';

/** La conformité exigée à la commande vaut aussi au moment de la payer. */
export async function isStillSold(
  compliance: ComplianceService,
  db: Database | Transaction,
  order: typeof orders.$inferSelect,
  correlationId: string,
): Promise<boolean> {
  const lines = await db.select().from(orderLine).where(eq(orderLine.orderId, order.id));
  const { status } = await compliance.assess({
    countryCode: order.destinationCountry,
    currency: order.currency,
    lines: lines.map((line) => ({
      productId: (line.snapshot as { productId: string }).productId,
      variantId: line.variantId,
      goodsMinor: numericToMinor(line.unitPrice, order.currency) * line.qty,
      quantity: line.qty,
    })),
    shippingMinor: (order.snapshot as { shippingMinor: number }).shippingMinor,
    incoterm: order.incoterm,
    salesMode: order.salesMode,
    correlationId,
  });
  // Un devis accepté peut porter des frais non chiffrés ; une vente interdite reste refusée.
  return order.quoteId === null ? status === 'confirmed' : status !== 'blocked';
}
