// Devis : offres rédigées par une personne, envoyées par une autre, figées une fois écrites.
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import {
  businessAccount,
  cart,
  cartItem,
  emailUser,
  orders,
  product,
  productVariant,
  quoteMessage,
  quoteRequest,
  quoteRevision,
  type Database,
  type Transaction,
} from '@fanours/db';
import { resolvePurchaseRules, type SalesMode } from '@fanours/domain';
import { createTranslator } from '@fanours/i18n';
import type { TriggerId } from '@fanours/domain';
import { writeAudit } from '../../common/audit.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { assertCanHold } from '../checkout/hold-limits.js';
import { ApiError } from '../../common/errors.js';
import type { CartLine } from '../cart/cart.service.js';
import type { CatalogLocale } from '../catalog/contracts.js';
import { CheckoutService, type Priced } from '../checkout/checkout.service.js';
import type { Address } from '../checkout/contracts.js';
import { ComplianceService } from '../compliance/compliance.service.js';
import {
  revisionContent,
  type AcceptInput,
  type RevisionContent,
  type RevisionInput,
} from './contracts.js';
import { effectiveStatus, type QuoteStatus } from './status.js';

/** Au-delà, les prix et les règles ont trop de chances d'avoir bougé. */
const MAX_VALIDITY_MS = 90 * 86_400_000;
const OPEN: readonly QuoteStatus[] = ['submitted', 'sent', 'negotiating', 'expired'];

export interface RequestSnapshot {
  readonly contactEmail: string;
  readonly locale: string;
  readonly shippingAddress: Address;
  readonly billingAddress: Address;
  readonly note: string | null;
  readonly currency: string;
  /** Absent des demandes anciennes : la vente sur devis est alors en gros. */
  readonly salesMode?: SalesMode;
  readonly lines: readonly {
    variantId: string;
    sku: string;
    name: string;
    quantity: number;
  }[];
}

type Quote = typeof quoteRequest.$inferSelect & { effective: QuoteStatus };

@Injectable()
export class QuoteService {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(ComplianceService) private readonly compliance: ComplianceService,
    @Inject(CheckoutService) private readonly checkout: CheckoutService,
  ) {}

  /** `ownerId` : la vue de l'acheteur, sans brouillon ni note interne. */
  async detail(id: string, ownerId?: string, internal = ownerId === undefined) {
    const { db } = this.deps;
    const quote = await this.find(db, id, ownerId);
    const kept = quote.snapshot as RequestSnapshot;
    const buyer = ownerId !== undefined;
    const revisions = await db
      .select()
      .from(quoteRevision)
      .where(
        and(eq(quoteRevision.quoteId, id), buyer ? isNotNull(quoteRevision.sentAt) : undefined),
      )
      .orderBy(desc(quoteRevision.revisionNo));
    const messages = await db
      .select()
      .from(quoteMessage)
      .where(
        and(eq(quoteMessage.quoteId, id), internal ? undefined : eq(quoteMessage.internal, false)),
      )
      .orderBy(asc(quoteMessage.createdAt));
    return {
      id,
      orderId: (await this.orderOf(db, id))?.id ?? null,
      number: quote.number,
      status: quote.effective,
      country: kept.shippingAddress.country,
      currency: kept.currency,
      createdAt: quote.createdAt.toISOString(),
      salesMode: kept.salesMode ?? 'wholesale',
      note: kept.note,
      requested: kept.lines.map(({ variantId, sku, name, quantity }) => ({
        variantId,
        sku,
        name,
        quantity,
      })),
      revisions: revisions.map((row) => {
        const { lines, paymentTerms, quote: offer } = revisionContent.parse(row.content);
        return {
          revisionNo: row.revisionNo,
          sent: row.sentAt !== null,
          sentAt: row.sentAt?.toISOString() ?? null,
          validUntil: row.validUntil.toISOString(),
          reason: row.reason,
          currency: offer.currency,
          lines,
          subtotalMinor: offer.subtotalMinor,
          shippingMinor: offer.shipping!.amountMinor,
          incoterm: offer.shipping!.incoterm,
          minDays: offer.shipping!.minDays,
          maxDays: offer.shipping!.maxDays,
          charges: offer.charges,
          chargesCollectedMinor: offer.chargesCollectedMinor,
          dueOnDeliveryMinor: offer.dueOnDeliveryMinor,
          totalMinor: offer.totalMinor!,
          paymentTerms,
          documents: offer.documents,
          warnings: offer.warnings,
        };
      }),
      messages: messages.map((row) => ({
        body: row.body,
        fromTeam: row.authorId !== quote.userId,
        internal: row.internal,
        at: row.createdAt.toISOString(),
      })),
    };
  }

  /** Brouillon : montants des frais calculés par le serveur, jamais saisis. */
  async draft(actorId: string, id: string, input: RevisionInput, correlationId: string) {
    const quote = await this.find(this.deps.db, id);
    const content = await this.content(quote, input, correlationId);
    const validUntil = new Date(input.validUntil);
    const ahead = validUntil.getTime() - Date.now();
    if (ahead <= 0 || ahead > MAX_VALIDITY_MS) throw new ApiError('validation_failed');

    return this.deps.db.transaction(async (tx) => {
      const current = await this.open(tx, id, actorId);
      const [last] = await tx
        .select({ no: sql<number>`coalesce(max(${quoteRevision.revisionNo}), 0)::int` })
        .from(quoteRevision)
        .where(eq(quoteRevision.quoteId, id));
      const revisionNo = last!.no + 1;
      await tx.insert(quoteRevision).values({
        quoteId: current.id,
        revisionNo,
        content,
        reason: input.reason,
        validUntil,
        createdBy: actorId,
      });
      await this.audit(tx, 'quote.revision_drafted', id, actorId, correlationId);
      return { revisionNo };
    });
  }

  /** Seconde personne : c'est l'envoi qui montre l'offre à l'acheteur. */
  async send(actorId: string, id: string, revisionNo: number, correlationId: string) {
    await this.deps.db.transaction(async (tx) => {
      const quote = await this.open(tx, id, actorId);
      const rows = await tx.select().from(quoteRevision).where(eq(quoteRevision.quoteId, id));
      const target = rows.find((row) => row.revisionNo === revisionNo);
      if (!target) throw new ApiError('not_found');
      // Ni déjà envoyée, ni dépassée par une offre plus récente, ni périmée.
      if (
        target.validUntil <= new Date() ||
        rows.some((row) => row.sentAt !== null && row.revisionNo >= revisionNo)
      ) {
        throw new ApiError('conflict');
      }
      if (target.createdBy === actorId) throw new ApiError('self_approval_forbidden');
      await tx
        .update(quoteRevision)
        .set({ sentBy: actorId, sentAt: sql`now()` })
        .where(eq(quoteRevision.id, target.id));
      await this.move(tx, id, 'sent');
      await this.tell(tx, quote, 'quote_sent', `${id}:${revisionNo}`);
      await this.audit(tx, 'quote.revision_sent', id, actorId, correlationId);
    });
  }

  /** Acheteur et équipe écrivent sur la même demande ; une note interne reste à l'équipe. */
  async message(
    actorId: string,
    id: string,
    input: { body: string; internal?: boolean },
    side: 'buyer' | 'team',
  ) {
    await this.deps.db.transaction(async (tx) => {
      const quote = await this.find(tx, id, side === 'buyer' ? actorId : undefined, true);
      const internal = input.internal === true;
      if (!internal && !OPEN.includes(quote.effective)) throw new ApiError('conflict');
      const [written] = await tx
        .insert(quoteMessage)
        .values({ quoteId: id, authorId: actorId, body: input.body, internal })
        .returning({ id: quoteMessage.id });
      if (side === 'buyer' && quote.status === 'sent') await this.move(tx, id, 'negotiating');
      if (side === 'team' && !internal) {
        await this.tell(tx, quote, 'quote_reply', written!.id);
      }
    });
  }

  /** Offre acceptée → commande aux montants figés. Rejouer rend la même commande. */
  async accept(
    buyer: { userId: string; email: string; correlationId: string },
    id: string,
    input: AcceptInput,
  ): Promise<{ id: string; number: string }> {
    const before = await this.find(this.deps.db, id, buyer.userId);
    const made = await this.orderOf(this.deps.db, id);
    if (made) return made;
    const kept = before.snapshot as RequestSnapshot;
    const salesMode = kept.salesMode ?? 'wholesale';
    const offer = await this.latest(this.deps.db, id, input.revisionNo);
    const { lines, quote, charges, paymentTerms } = revisionContent.parse(offer.content);
    // La vente a pu être interdite depuis l'envoi de l'offre.
    const { status } = await this.compliance.assess({
      countryCode: kept.shippingAddress.country,
      currency: quote.currency,
      lines: lines.map((line) => ({
        productId: line.productId,
        variantId: line.variantId,
        goodsMinor: line.totalAmountMinor,
        quantity: line.quantity,
      })),
      shippingMinor: quote.shipping!.amountMinor,
      incoterm: quote.shipping!.incoterm,
      salesMode,
      correlationId: buyer.correlationId,
    });
    if (status === 'blocked') throw new ApiError('conflict');
    if (quote.shipping!.incoterm === 'DAP' && !input.acknowledgeDeliveryCharges) {
      throw new ApiError('validation_failed');
    }

    return this.deps.db.transaction(async (tx) => {
      const current = await this.find(tx, id, buyer.userId, true);
      const same = await this.orderOf(tx, id);
      if (same) return same;
      if (current.effective !== 'sent' && current.effective !== 'negotiating') {
        throw new ApiError('conflict');
      }
      // Sous verrou : aucune offre plus récente n'a pu être envoyée entre-temps.
      await this.latest(tx, id, input.revisionNo);
      const [suspended] = await tx
        .select({ id: businessAccount.id })
        .from(businessAccount)
        .where(
          and(eq(businessAccount.userId, buyer.userId), eq(businessAccount.status, 'suspended')),
        );
      if (suspended) throw new ApiError('conflict');
      await assertCanHold(
        tx,
        buyer.userId,
        { currency: quote.currency, totalMinor: quote.totalMinor ?? 0, units: 0 },
        { newOrder: true, negotiated: true },
      );

      // La réservation de stock passe par un panier : il naît clos, hors du panier en cours.
      const [basket] = await tx
        .insert(cart)
        .values({
          userId: buyer.userId,
          currency: quote.currency,
          salesMode,
          closedAt: new Date(),
        })
        .returning();
      await tx.insert(cartItem).values(
        lines.map((line) => ({
          cartId: basket!.id,
          variantId: line.variantId,
          qty: line.quantity,
          idempotencyKey: `quote:${id}:${line.variantId}`,
        })),
      );
      const order = await this.checkout.write(
        tx,
        { ...buyer, locale: kept.locale as CatalogLocale },
        `quote:${id}`,
        {
          shippingAddress: kept.shippingAddress,
          billingAddress: kept.billingAddress,
          couponCode: null,
          acknowledgeDeliveryCharges: input.acknowledgeDeliveryCharges,
        },
        {
          cart: basket!,
          lines: lines.map((line) => ({ ...line, issue: null }) as unknown as CartLine),
          quote,
          charges: charges as Priced['charges'],
        },
        {
          id,
          number: current.number,
          revisionId: offer.id,
          revisionNo: offer.revisionNo,
          paymentTerms,
          chargeTexts:
            quote.shipping!.incoterm === 'DAP' && quote.dueOnDeliveryMinor === 0
              ? [createTranslator(kept.locale as CatalogLocale)('quote.chargesUnknown')]
              : [],
        },
      );
      await this.move(tx, id, 'converted');
      await this.tell(tx, current, 'quote_accepted', id);
      await this.audit(tx, 'quote.accepted', id, buyer.userId, buyer.correlationId);
      return order;
    });
  }

  private async orderOf(db: Database | Transaction, quoteId: string) {
    const [found] = await db
      .select({ id: orders.id, number: orders.number })
      .from(orders)
      .where(eq(orders.quoteId, quoteId));
    return found;
  }

  /** Seule la dernière offre envoyée s'accepte. */
  private async latest(db: Database | Transaction, quoteId: string, revisionNo: number) {
    const [row] = await db
      .select()
      .from(quoteRevision)
      .where(and(eq(quoteRevision.quoteId, quoteId), isNotNull(quoteRevision.sentAt)))
      .orderBy(desc(quoteRevision.revisionNo))
      .limit(1);
    if (!row || row.revisionNo !== revisionNo) throw new ApiError('conflict');
    return row;
  }

  async reject(userId: string, id: string, correlationId: string) {
    await this.deps.db.transaction(async (tx) => {
      const quote = await this.find(tx, id, userId, true);
      if (quote.effective !== 'sent' && quote.effective !== 'negotiating') {
        throw new ApiError('conflict');
      }
      await this.move(tx, id, 'rejected');
      await this.tell(tx, quote, 'quote_rejected', id);
      await this.audit(tx, 'quote.rejected', id, userId, correlationId);
    });
  }

  private async content(
    quote: Quote,
    input: RevisionInput,
    correlationId: string,
  ): Promise<RevisionContent> {
    const kept = quote.snapshot as RequestSnapshot;
    const salesMode = kept.salesMode ?? 'wholesale';
    const ids = input.lines.map((line) => line.variantId);
    if (new Set(ids).size !== ids.length || input.minDays > input.maxDays) {
      throw new ApiError('validation_failed');
    }
    const sold = await this.deps.db
      .select({ variant: productVariant, product })
      .from(productVariant)
      .innerJoin(product, eq(product.id, productVariant.productId))
      .where(
        and(
          inArray(productVariant.id, ids),
          eq(productVariant.isActive, true),
          eq(product.status, 'published'),
        ),
      );
    const lines = input.lines.map((line) => {
      // Une offre répond à la demande : seuls les articles demandés y figurent.
      const asked = kept.lines.find((row) => row.variantId === line.variantId);
      const found = sold.find((row) => row.variant.id === line.variantId);
      if (!asked || !found) throw new ApiError('validation_failed');
      const rules = resolvePurchaseRules({
        salesModes: found.product.salesModes as SalesMode[],
        requestedMode: salesMode,
        moq: found.product.moq,
        orderMultiple: found.product.orderMultiple,
        variantMoq: found.variant.moq,
        variantOrderMultiple: found.variant.orderMultiple,
        quantity: line.quantity,
      });
      if (!rules.allowed) throw new ApiError('validation_failed');
      return {
        ...line,
        productId: found.product.id,
        sku: asked.sku,
        name: asked.name,
        totalAmountMinor: line.quantity * line.unitAmountMinor,
      };
    });
    const subtotalMinor = lines.reduce((total, line) => total + line.totalAmountMinor, 0);

    const assessed = await this.compliance.assess({
      countryCode: kept.shippingAddress.country,
      currency: kept.currency,
      lines: lines.map((line) => ({
        productId: line.productId,
        variantId: line.variantId,
        goodsMinor: line.totalAmountMinor,
        quantity: line.quantity,
      })),
      shippingMinor: input.shippingMinor,
      incoterm: input.incoterm,
      salesMode,
      correlationId,
    });
    const confirmed = assessed.status === 'confirmed';
    // Vente interdite, ou droits payés par nous sans montant validé : pas d'offre.
    if (assessed.status === 'blocked') throw new ApiError('conflict');
    if (input.incoterm === 'DDP' && !confirmed) throw new ApiError('validation_failed');
    const charges = confirmed ? assessed.totalMinor! : 0;
    const collected = input.incoterm === 'DDP' ? charges : 0;

    return {
      lines,
      paymentTerms: input.paymentTerms,
      computedAt: new Date().toISOString(),
      charges: assessed.components.map((c) => ({
        type: c.ruleType,
        ruleId: c.ruleId,
        versionId: c.versionId,
        certainty: c.certainty,
        amountMinor: c.amountMinor,
        source: c.source,
      })),
      quote: {
        status: 'orderable',
        reasons: [...assessed.reasons],
        currency: kept.currency,
        subtotalMinor,
        discountMinor: 0,
        coupon: null,
        shipping: {
          amountMinor: input.shippingMinor,
          incoterm: input.incoterm,
          minDays: input.minDays,
          maxDays: input.maxDays,
        },
        charges: assessed.components.map((c) => ({
          type: c.ruleType,
          certainty: c.certainty,
          amountMinor: c.certainty === 'validated' ? c.amountMinor : null,
          lowMinor: c.lowMinor,
          highMinor: c.highMinor,
        })),
        chargesCollectedMinor: collected,
        dueOnDeliveryMinor: input.incoterm === 'DAP' ? charges : 0,
        totalMinor: subtotalMinor + input.shippingMinor + collected,
        display: null,
        documents: [...assessed.documents],
        warnings: [...assessed.warnings],
      },
    };
  }

  private async find(
    db: Database | Transaction,
    id: string,
    ownerId?: string,
    lock = false,
  ): Promise<Quote> {
    const query = db
      .select()
      .from(quoteRequest)
      .where(
        and(
          eq(quoteRequest.id, id),
          ownerId === undefined ? undefined : eq(quoteRequest.userId, ownerId),
        ),
      );
    const [row] = await (lock ? query.for('update') : query);
    if (!row) throw new ApiError('not_found');
    const [state] = await db
      .select({ effective: effectiveStatus })
      .from(quoteRequest)
      .where(eq(quoteRequest.id, id));
    return { ...row, effective: state!.effective };
  }

  /** Demande encore ouverte, verrouillée, et qui n'est pas celle de l'agent lui-même. */
  private async open(tx: Transaction, id: string, actorId: string): Promise<Quote> {
    const quote = await this.find(tx, id, undefined, true);
    if (quote.userId === actorId) throw new ApiError('self_approval_forbidden');
    if (!OPEN.includes(quote.effective)) throw new ApiError('conflict');
    return quote;
  }

  private async move(tx: Transaction, id: string, status: QuoteStatus): Promise<void> {
    await tx
      .update(quoteRequest)
      .set({ status, updatedAt: new Date() })
      .where(eq(quoteRequest.id, id));
  }

  private tell(tx: Transaction, quote: Quote, template: TriggerId, key: string) {
    return emailUser(tx, quote.userId, template, `${template}:${key}`, {
      path: `devis/${quote.id}`,
      reference: quote.number,
    });
  }

  private audit(
    tx: Transaction,
    action: string,
    objectId: string,
    actorId: string,
    correlationId: string,
  ) {
    return writeAudit(tx, {
      action,
      objectType: 'quote_request',
      objectId,
      actorId,
      correlationId,
    });
  }
}
