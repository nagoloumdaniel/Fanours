import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { invoice, invoiceCounter, notify, orderLine, orders, type Transaction } from '@fanours/db';
import { DEFAULT_LOCALE, isLocale } from '@fanours/i18n';
import { numericToMinor, fromMinorUnits } from '@fanours/pricing';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import type { Address } from '../checkout/contracts.js';
import { storeFor } from '../../common/object-store.js';
import { signedQuery, validLink } from './documents.js';
import { renderDocument, type DocumentSnapshot } from './pdf.js';

export const TEMPLATE_VERSION = '1';

type OrderRow = typeof orders.$inferSelect;
type InvoiceType = 'receipt' | 'credit_note';

@Injectable()
export class InvoiceService {
  constructor(@Inject(DEPS) private readonly deps: AppDeps) {}

  /** Dans la transaction du paiement ou du remboursement confirmé. Contenu figé. */
  async issue(
    tx: Transaction,
    order: OrderRow,
    input: { type: InvoiceType; amountMinor: number; refundId?: string; test: boolean },
  ): Promise<void> {
    const { type, amountMinor, refundId = null, test } = input;
    const { rows } = await tx.execute<{ year: number }>(
      sql`SELECT extract(year FROM now())::int AS year`,
    );
    const { year } = rows[0]!;
    // Le compteur verrouille jusqu'au COMMIT : ni trou ni doublon.
    const [counter] = await tx
      .insert(invoiceCounter)
      .values({ type, year, last: 1 })
      .onConflictDoUpdate({
        target: [invoiceCounter.type, invoiceCounter.year],
        set: { last: sql`${invoiceCounter.last} + 1` },
      })
      .returning({ last: invoiceCounter.last });
    const seq = counter!.last;
    const prefix = type === 'receipt' ? 'RC' : 'AV';
    const kept = order.snapshot as Kept;
    await tx.insert(invoice).values({
      number: `${prefix}-${year}-${String(seq).padStart(6, '0')}`,
      seq,
      type,
      orderId: order.id,
      refundId,
      currency: order.currency,
      total: fromMinorUnits(amountMinor, order.currency),
      locale: isLocale(kept.locale) ? kept.locale : DEFAULT_LOCALE,
      templateVersion: TEMPLATE_VERSION,
      snapshot: await this.snapshot(tx, order, type, amountMinor, test),
    });
    const told = type === 'receipt' ? 'invoice_available' : 'credit_note_available';
    await notify(tx, order, told, `${told}:${refundId ?? order.id}:${seq}`, amountMinor);
  }

  private async snapshot(
    tx: Transaction,
    order: OrderRow,
    type: InvoiceType,
    amountMinor: number,
    test: boolean,
  ): Promise<DocumentSnapshot> {
    const kept = order.snapshot as Kept;
    const to = kept.billingAddress;
    const base = {
      test,
      orderNumber: order.number,
      currency: order.currency,
      totalMinor: amountMinor,
      buyer: [
        to.recipient,
        to.company,
        to.line1,
        to.line2,
        [to.postalCode, to.city].filter(Boolean).join(' '),
        to.country,
      ].filter((line): line is string => Boolean(line)),
    };
    // Un avoir porte sur un montant, pas sur des lignes.
    if (type === 'credit_note') return { ...base, lines: [], amounts: [] };
    const lines = await tx
      .select()
      .from(orderLine)
      .where(eq(orderLine.orderId, order.id))
      .orderBy(asc(orderLine.sku));
    const rows = [
      { label: 'cart.subtotal' as const, amountMinor: kept.subtotalMinor },
      { label: 'coupon.discount' as const, amountMinor: -kept.discountMinor },
      { label: 'checkout.shippingCost' as const, amountMinor: kept.shippingMinor },
      { label: 'checkout.charges' as const, amountMinor: kept.chargesCollectedMinor },
    ];
    return {
      ...base,
      lines: lines.map((line) => {
        const unit = numericToMinor(line.unitPrice, order.currency);
        return {
          name: (line.snapshot as { name: string }).name,
          sku: line.sku,
          quantity: line.qty,
          unitAmountMinor: unit,
          totalAmountMinor: unit * line.qty,
        };
      }),
      amounts: rows.filter((row) => row.label === 'cart.subtotal' || row.amountMinor !== 0),
    };
  }

  /** `userId` absent : vue de l'équipe finance. */
  async list(userId: string | undefined, orderId?: string) {
    const rows = await this.deps.db
      .select({ invoice, orderNumber: orders.number })
      .from(invoice)
      .innerJoin(orders, eq(orders.id, invoice.orderId))
      .where(
        and(
          userId === undefined ? undefined : eq(orders.userId, userId),
          orderId === undefined ? undefined : eq(orders.id, orderId),
        ),
      )
      .orderBy(desc(invoice.issuedAt), desc(invoice.number))
      .limit(100);
    return rows.map(({ invoice: row, orderNumber }) => ({
      id: row.id,
      number: row.number,
      type: row.type as InvoiceType,
      orderId: row.orderId,
      orderNumber,
      currency: row.currency,
      totalMinor: numericToMinor(row.total, row.currency),
      issuedAt: row.issuedAt.toISOString(),
    }));
  }

  /** Lien de cinq minutes, rendu au seul propriétaire de la commande. */
  async link(userId: string, id: string): Promise<{ url: string }> {
    const [found] = await this.deps.db
      .select({ id: invoice.id })
      .from(invoice)
      .innerJoin(orders, eq(orders.id, invoice.orderId))
      .where(and(eq(invoice.id, id), eq(orders.userId, userId)));
    if (!found) throw new ApiError('not_found');
    return { url: `/v1/documents/${id}?${signedQuery(this.deps.config.sessionSecret, id)}` };
  }

  /** La signature tient lieu de session. Le PDF est produit à la première lecture. */
  async download(id: string, expires: number, signature: string) {
    if (!validLink(this.deps.config.sessionSecret, id, expires, signature)) {
      throw new ApiError('not_found');
    }
    const store = storeFor(this.deps);
    if (!store) throw new ApiError('upstream_unavailable');
    const [row] = await this.deps.db.select().from(invoice).where(eq(invoice.id, id));
    if (!row) throw new ApiError('not_found');
    let content = row.pdfStorageKey ? await store.get(row.pdfStorageKey) : null;
    if (!content) {
      content = await renderDocument({
        type: row.type as InvoiceType,
        number: row.number,
        issuedAt: row.issuedAt,
        locale: isLocale(row.locale) ? row.locale : DEFAULT_LOCALE,
        snapshot: row.snapshot as DocumentSnapshot,
      });
      const key = `invoices/${row.id}.pdf`;
      await store.put(key, content, 'application/pdf');
      await this.deps.db.update(invoice).set({ pdfStorageKey: key }).where(eq(invoice.id, id));
    }
    return { content, fileName: `${row.number}.pdf` };
  }
}

interface Kept {
  readonly locale: string;
  readonly billingAddress: Address;
  readonly subtotalMinor: number;
  readonly discountMinor: number;
  readonly shippingMinor: number;
  readonly chargesCollectedMinor: number;
}
