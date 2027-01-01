// Recalcul complet côté serveur : prix, coupon, transport, droits. Puis la commande.
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import {
  appendOutboxEvent,
  emailUser,
  cart,
  cartItem,
  orderLine,
  orders,
  orderStatusEvent,
  payment,
  quoteRequest,
  releaseCartStock,
  releaseCoupon,
  shippingRate,
  tradeCountry,
  type Database,
  type Transaction,
} from '@fanours/db';
import {
  ORDER_HOLD_SECONDS,
  allowedTransitions,
  type OrderRole,
  type OrderStatus,
} from '@fanours/domain';
import { createTranslator, formatMoney } from '@fanours/i18n';
import { fromMinorUnits, numericToMinor } from '@fanours/pricing';
import { writeAudit } from '../../common/audit.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import { RATE_LIMITS, rateLimit } from '../../common/rate-limit.js';
import { PricingService } from '../pricing/pricing.service.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { CartService, type CartLine, type CartRow } from '../cart/cart.service.js';
import type { CatalogLocale } from '../catalog/contracts.js';
import { ComplianceService } from '../compliance/compliance.service.js';
import type { Assessment } from '@fanours/compliance';
import { CouponsService } from '../coupons/coupons.service.js';
import { FxService } from '../fx/fx.js';
import { StockService } from '../stock/stock.service.js';
import {
  TERMS_VERSION,
  type Address,
  type CheckoutQuote,
  type OrderInput,
  type QuoteRequestInput,
} from './contracts.js';
import { assertCanHold } from './hold-limits.js';
import { closeAbandonedPages } from '../payment/pages.js';
import { providerFor } from '../payment/provider.js';
import { effectiveStatus } from '../quote/status.js';

export interface CancelActor {
  readonly userId: string;
  readonly staff: boolean;
  readonly roles: readonly OrderRole[];
  readonly correlationId: string;
}

export interface Buyer {
  readonly userId: string;
  readonly email: string;
  readonly locale: CatalogLocale;
  readonly correlationId: string;
}

/** Commande née d'un devis accepté : prix et conditions viennent de l'offre. */
export interface FromQuote {
  readonly id: string;
  readonly number: string;
  readonly revisionId: string;
  readonly revisionNo: number;
  readonly paymentTerms: string;
  /** Ce que l'acheteur a lu quand les frais à l'arrivée ne sont pas chiffrés. */
  readonly chargeTexts: readonly string[];
}

export interface Priced {
  readonly cart: CartRow;
  readonly lines: readonly CartLine[];
  readonly quote: CheckoutQuote;
  readonly charges: readonly {
    readonly type: string;
    readonly ruleId: string;
    readonly versionId: string;
    readonly certainty: string;
    readonly amountMinor: number | null;
    readonly source: Assessment['components'][number]['source'];
  }[];
}

/** Répartition au prorata en entiers : la somme des parts égale toujours le montant. */
export function prorate(amount: number, weights: readonly number[]): number[] {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let left = amount;
  return weights.map((weight, index) => {
    const part =
      index === weights.length - 1 || total === 0
        ? left
        : Number((BigInt(amount) * BigInt(weight)) / BigInt(total));
    left -= part;
    return part;
  });
}

/** Les mêmes messages et le même format que l'écran de commande. */
function chargeTexts(quote: CheckoutQuote, locale: CatalogLocale): string[] {
  const t = createTranslator(locale);
  const money = (amount: number) => formatMoney(amount, quote.currency, locale);
  if (quote.dueOnDeliveryMinor > 0) {
    const amount = money(quote.dueOnDeliveryMinor);
    return [t('checkout.dueOnDelivery', { amount }), t('checkout.ackCharges')];
  }
  if (quote.chargesCollectedMinor > 0) {
    return [`${t('checkout.charges')} : ${money(quote.chargesCollectedMinor)}`];
  }
  return [];
}

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

@Injectable()
export class CheckoutService {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(CartService) private readonly carts: CartService,
    @Inject(ComplianceService) private readonly compliance: ComplianceService,
    @Inject(CouponsService) private readonly coupons: CouponsService,
    @Inject(StockService) private readonly stock: StockService,
    @Inject(FxService) private readonly fx: FxService,
  ) {}

  /** Les mêmes services, lisant tous dans la transaction : une seule connexion. */
  private within(tx: Transaction): CheckoutService {
    const deps = { ...this.deps, db: tx as unknown as Database };
    const fx = new FxService(deps);
    const pricing = new PricingService(deps, new CatalogService(deps));
    return new CheckoutService(
      deps,
      new CartService(deps, pricing, fx),
      new ComplianceService(deps),
      new CouponsService(deps),
      this.stock,
      fx,
    );
  }

  async countries(): Promise<string[]> {
    const rows = await this.deps.db.select({ code: tradeCountry.code }).from(tradeCountry);
    return rows.map((row) => row.code).sort();
  }

  async price(
    buyer: Buyer,
    countryCode: string,
    couponCode: string | null,
    display?: string,
  ): Promise<Priced> {
    const { row } = await this.carts.find({ userId: buyer.userId, tokenHash: null });
    if (!row) throw new ApiError('conflict');
    const lines = await this.carts.lines(row, buyer.userId, buyer.locale);
    // Une ligne en défaut se corrige dans le panier, pas au moment de commander.
    if (lines.length === 0 || lines.some((line) => line.issue !== null)) {
      throw new ApiError('conflict');
    }
    const { currency } = row;
    const goods = lines.map((line) => line.totalAmountMinor!);
    const subtotalMinor = sum(goods);
    const coupon = couponCode
      ? await this.coupons.evaluate(couponCode, subtotalMinor, currency, buyer.userId)
      : null;
    const discountMinor = coupon?.discountMinor ?? 0;

    const [rate] = await this.deps.db
      .select()
      .from(shippingRate)
      .where(
        and(
          eq(shippingRate.country, countryCode),
          eq(shippingRate.currency, currency),
          eq(shippingRate.isActive, true),
        ),
      );
    const kilos = Math.ceil(sum(lines.map((line) => line.grossWeightG * line.quantity)) / 1000);
    const shippingMinor = rate
      ? numericToMinor(rate.baseAmount, currency) +
        numericToMinor(rate.perKgAmount, currency) * kilos
      : null;

    const discounts = prorate(discountMinor, goods);
    const result = await this.compliance.assess({
      countryCode,
      currency,
      lines: lines.map((line, i) => ({
        productId: line.productId,
        variantId: line.variantId,
        goodsMinor: goods[i]! - discounts[i]!,
        quantity: line.quantity,
      })),
      shippingMinor,
      incoterm: rate?.incoterm ?? null,
      salesMode: row.salesMode,
      correlationId: buyer.correlationId,
    });

    const status =
      result.status === 'blocked'
        ? 'blocked'
        : result.status === 'confirmed' && rate
          ? 'orderable'
          : 'quote_only';
    const orderable = status === 'orderable';
    const incoterm = (rate?.incoterm ?? null) as 'DAP' | 'DDP' | null;
    const chargesMinor = orderable ? result.totalMinor! : 0;
    const collected = incoterm === 'DDP' ? chargesMinor : 0;
    const totalMinor = orderable
      ? subtotalMinor - discountMinor + shippingMinor! + collected
      : null;
    const converted =
      display && totalMinor !== null
        ? await this.fx.display({ amountMinor: totalMinor, currency }, display)
        : null;

    return {
      cart: row,
      lines,
      charges: result.components.map((c) => ({
        type: c.ruleType,
        ruleId: c.ruleId,
        versionId: c.versionId,
        certainty: c.certainty,
        amountMinor: c.amountMinor,
        source: c.source,
      })),
      quote: {
        status,
        reasons: [...result.reasons, ...(rate ? [] : ['shipping_unavailable'])],
        currency,
        subtotalMinor,
        discountMinor,
        coupon: coupon === null ? null : coupon.valid ? 'applied' : coupon.reason,
        shipping: rate
          ? {
              amountMinor: shippingMinor!,
              incoterm: incoterm!,
              minDays: rate.minDays,
              maxDays: rate.maxDays,
            }
          : null,
        charges: result.components.map((c) => ({
          type: c.ruleType,
          certainty: c.certainty,
          // Un montant non validé ne s'affiche que comme fourchette indicative.
          amountMinor: c.certainty === 'validated' ? c.amountMinor : null,
          lowMinor: c.lowMinor,
          highMinor: c.highMinor,
        })),
        chargesCollectedMinor: collected,
        dueOnDeliveryMinor: incoterm === 'DAP' ? chargesMinor : 0,
        totalMinor,
        display: converted?.isIndicative
          ? { currency: converted.display.currency, totalMinor: converted.display.amountMinor }
          : null,
        documents: [...result.documents],
        warnings: [...result.warnings],
      },
    };
  }

  /** Commande en attente de paiement : tout ou rien, dans une seule transaction. */
  async order(buyer: Buyer, input: OrderInput): Promise<{ id: string; number: string }> {
    const key = `${buyer.userId}:${input.idempotencyKey}`;
    const replay = await this.byKey(this.deps.db, key);
    if (replay) return replay;

    return this.deps.db.transaction(async (tx) => {
      // Le verrou d'abord : un double envoi attend, puis retrouve sa commande.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${key}))`);
      const same = await this.byKey(tx, key);
      if (same) return same;
      const priced = await this.within(tx).price(
        buyer,
        input.shippingAddress.country,
        input.couponCode,
      );
      const { quote } = priced;
      if (
        quote.status !== 'orderable' ||
        quote.totalMinor !== input.expectedTotalMinor ||
        (quote.coupon !== null && quote.coupon !== 'applied')
      ) {
        throw new ApiError('conflict');
      }
      // Les frais à l'arrivée se confirment explicitement (cahier §11.4).
      if (quote.dueOnDeliveryMinor > 0 && !input.acknowledgeDeliveryCharges) {
        throw new ApiError('validation_failed');
      }
      await this.lockCart(tx, priced);
      await assertCanHold(
        tx,
        buyer.userId,
        {
          currency: quote.currency,
          totalMinor: quote.totalMinor,
          units: priced.lines.reduce((units, line) => units + line.quantity, 0),
        },
        { newOrder: true },
      );
      return this.write(tx, buyer, key, input, priced);
    });
  }

  /** Le panier relu sous verrou doit être exactement celui qui vient d'être chiffré. */
  private async lockCart(tx: Transaction, { cart: row, lines }: Priced): Promise<void> {
    const [current] = await tx.select().from(cart).where(eq(cart.id, row.id)).for('update');
    const items = await tx.select().from(cartItem).where(eq(cartItem.cartId, row.id));
    const shape = (list: readonly { variantId: string; quantity: number }[]) =>
      list
        .map((item) => `${item.variantId}:${item.quantity}`)
        .sort()
        .join();
    const stored = items.map((item) => ({ variantId: item.variantId, quantity: item.qty }));
    if (!current || current.closedAt !== null || shape(stored) !== shape(lines)) {
      throw new ApiError('conflict');
    }
  }

  async write(
    tx: Transaction,
    buyer: Buyer,
    key: string,
    input: Omit<OrderInput, 'idempotencyKey' | 'acceptTerms' | 'expectedTotalMinor'>,
    priced: Priced,
    from?: FromQuote,
  ) {
    // Sans prestataire, la commande réserverait du stock que personne ne peut payer.
    if (!providerFor(this.deps.config)) throw new ApiError('upstream_unavailable');
    const { quote, lines, cart: row, charges } = priced;
    const { currency } = quote;
    const decimal = (value: number) => fromMinorUnits(value, currency);
    const net = lines.map((line) => line.totalAmountMinor!);
    const share = (types: readonly string[]) =>
      prorate(
        quote.chargesCollectedMinor === 0
          ? 0
          : sum(charges.filter((c) => types.includes(c.type)).map((c) => c.amountMinor ?? 0)),
        net,
      );
    const taxes = share(['vat', 'flat_fee', 'brokerage']);
    const duties = share(['duty']);

    const { rows } = await tx.execute<{ number: string; now: string }>(sql`
      SELECT 'FO-' || to_char(now(), 'YYYY') || '-'
             || lpad(nextval('order_number_seq')::text, 6, '0') AS number,
             to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS now`);
    const { number, now } = rows[0]!;
    const snapshot = {
      version: 1,
      cartId: row.id,
      locale: buyer.locale,
      contactEmail: buyer.email,
      shippingAddress: input.shippingAddress,
      billingAddress: input.billingAddress ?? input.shippingAddress,
      termsVersion: TERMS_VERSION,
      deliveryChargesAcknowledged: input.acknowledgeDeliveryCharges,
      couponCode: input.couponCode,
      subtotalMinor: quote.subtotalMinor,
      discountMinor: quote.discountMinor,
      shippingMinor: quote.shipping!.amountMinor,
      chargesCollectedMinor: quote.chargesCollectedMinor,
      dueOnDeliveryMinor: quote.dueOnDeliveryMinor,
      totalMinor: quote.totalMinor!,
      delivery: { minDays: quote.shipping!.minDays, maxDays: quote.shipping!.maxDays },
      // Versions de règles : de quoi justifier chaque montant plus tard.
      charges,
      // Ce que l'acheteur a lu sur les frais, et quand (cahier §11.4).
      estimate: {
        computedAt: now,
        texts: [...chargeTexts(quote, buyer.locale), ...(from?.chargeTexts ?? [])],
      },
      ...(from ? { quote: { number: from.number, revision: from.revisionNo } } : {}),
      documents: quote.documents,
      warnings: quote.warnings,
      holdExpiresAt: new Date(new Date(now).getTime() + ORDER_HOLD_SECONDS * 1000).toISOString(),
    };
    const [order] = await tx
      .insert(orders)
      .values({
        number,
        userId: buyer.userId,
        status: 'pending_payment',
        currency,
        totalAmount: decimal(quote.totalMinor!),
        idempotencyKey: key,
        incoterm: quote.shipping!.incoterm,
        salesMode: row.salesMode,
        destinationCountry: input.shippingAddress.country,
        snapshot,
        ...(from
          ? { quoteId: from.id, quoteRevisionId: from.revisionId, paymentTerms: from.paymentTerms }
          : {}),
        placedAt: sql`now()`,
      })
      .returning({ id: orders.id });
    const orderId = order!.id;

    await tx.insert(orderLine).values(
      lines.map((line, i) => ({
        orderId,
        variantId: line.variantId,
        sku: line.sku,
        qty: line.quantity,
        unitPrice: decimal(line.unitAmountMinor!),
        priceTierRef: { unitAmountMinor: line.unitAmountMinor, channel: row.salesMode },
        taxAmount: decimal(taxes[i]!),
        dutyAmount: decimal(duties[i]!),
        lineTotal: decimal(net[i]! + taxes[i]! + duties[i]!),
        snapshot: { name: line.name, productId: line.productId },
      })),
    );
    await tx.insert(orderStatusEvent).values({
      orderId,
      fromStatus: 'draft',
      toStatus: 'pending_payment',
      actorType: 'customer',
      actorId: buyer.userId,
      correlationId: buyer.correlationId,
    });

    // Ordre fixe des variantes : deux commandes simultanées ne s'interbloquent pas.
    for (const line of [...lines].sort((a, b) => a.variantId.localeCompare(b.variantId))) {
      const held = await this.stock.reserveIn(tx, {
        cartId: row.id,
        userId: buyer.userId,
        variantId: line.variantId,
        quantity: line.quantity,
        idempotencyKey: `${orderId}:${line.variantId}`,
        correlationId: buyer.correlationId,
        ttlSeconds: ORDER_HOLD_SECONDS,
        // Le panier d'un devis accepté naît clos.
        ordered: from !== undefined,
      });
      if (!held.reserved) throw new ApiError('conflict');
    }
    if (input.couponCode) {
      const used = await this.coupons.redeem(tx, {
        code: input.couponCode,
        orderId,
        userId: buyer.userId,
        subtotalMinor: quote.subtotalMinor,
        currency,
      });
      if (!used.valid || used.discountMinor !== quote.discountMinor) {
        throw new ApiError('conflict');
      }
    }
    await tx
      .update(cart)
      .set({ closedAt: sql`now()` })
      .where(eq(cart.id, row.id));
    await appendOutboxEvent(tx, {
      eventType: 'order.created',
      aggregateType: 'order',
      aggregateId: orderId,
      payload: { number },
      correlationId: buyer.correlationId,
      idempotencyKey: `order.created:${orderId}`,
    });
    await emailUser(tx, buyer.userId, 'order_created', `order_created:${orderId}`, {
      path: `commandes/${orderId}`,
      reference: number,
    });
    return { id: orderId, number };
  }

  /**
   * Annulation d'une commande jamais payée (T05b, T05c). Un paiement en cours
   * de traitement l'interdit : l'argent est peut-être déjà parti.
   */
  async cancel(id: string, actor: CancelActor): Promise<void> {
    await this.deps.db.transaction(async (tx) => {
      const [order] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.id, id), actor.staff ? undefined : eq(orders.userId, actor.userId)))
        .for('update');
      if (!order) throw new ApiError('not_found');
      const from = order.status as OrderStatus;
      const roles: readonly OrderRole[] = actor.staff ? actor.roles : ['customer'];
      const unpaid = from === 'pending_payment' || from === 'payment_failed';
      const allowed =
        unpaid &&
        roles.some((role) => allowedTransitions(from, role).some((t) => t.to === 'cancelled'));
      if (!allowed) throw new ApiError('conflict');

      await tx
        .update(orders)
        .set({ status: 'cancelled', updatedAt: new Date() })
        .where(eq(orders.id, id));
      await tx
        .update(payment)
        .set({ status: 'expired', updatedAt: new Date() })
        .where(and(eq(payment.orderId, id), eq(payment.status, 'pending')));
      await tx.insert(orderStatusEvent).values({
        orderId: id,
        fromStatus: from,
        toStatus: 'cancelled',
        actorType: actor.staff ? 'admin' : 'customer',
        actorId: actor.userId,
        correlationId: actor.correlationId,
      });
      await releaseCartStock(
        tx,
        (order.snapshot as { cartId: string }).cartId,
        actor.correlationId,
      );
      await releaseCoupon(tx, id);
      await appendOutboxEvent(tx, {
        eventType: 'order.cancelled',
        aggregateType: 'order',
        aggregateId: id,
        payload: {},
        correlationId: actor.correlationId,
        idempotencyKey: `order.cancelled:${id}`,
      });
      if (actor.staff) {
        await writeAudit(tx, {
          action: 'order.cancel',
          objectType: 'order',
          objectId: id,
          actorId: actor.userId,
          result: 'success',
          correlationId: actor.correlationId,
        });
      }
    });
    await this.closePages(id, actor.correlationId);
  }

  /** La commande est annulée quoi qu'il arrive : un prestataire en panne ne la retient pas. */
  private async closePages(orderId: string, correlationId: string): Promise<void> {
    const provider = providerFor(this.deps.config);
    if (!provider) return;
    try {
      await closeAbandonedPages(this.deps.db, provider, orderId);
    } catch (error) {
      this.deps.logger.error(
        { correlation_id: correlationId, error: (error as Error).name },
        'payment.page_left_open',
      );
    }
  }

  private async byKey(db: Database | Transaction, key: string) {
    const [found] = await db
      .select({ id: orders.id, number: orders.number })
      .from(orders)
      .where(eq(orders.idempotencyKey, key));
    return found;
  }

  async list(userId: string) {
    const rows = await this.deps.db
      .select()
      .from(orders)
      .where(eq(orders.userId, userId))
      .orderBy(desc(orders.createdAt))
      .limit(100);
    return rows.map(summary);
  }

  /** Toujours filtré par compte : la commande d'un autre n'existe pas. */
  async detail(userId: string, id: string) {
    const { db } = this.deps;
    const [row] = await db
      .select()
      .from(orders)
      .where(and(eq(orders.id, id), eq(orders.userId, userId)));
    if (!row) throw new ApiError('not_found');
    const lines = await db
      .select()
      .from(orderLine)
      .where(eq(orderLine.orderId, id))
      .orderBy(asc(orderLine.sku));
    const events = await db
      .select()
      .from(orderStatusEvent)
      .where(eq(orderStatusEvent.orderId, id))
      .orderBy(asc(orderStatusEvent.occurredAt));
    const kept = row.snapshot as {
      subtotalMinor: number;
      discountMinor: number;
      shippingMinor: number;
      chargesCollectedMinor: number;
      dueOnDeliveryMinor: number;
      delivery: { minDays: number; maxDays: number };
      documents: string[];
      shippingAddress: Address;
      billingAddress: Address;
    };
    const minor = (value: string) => numericToMinor(value, row.currency);
    return {
      ...summary(row),
      salesMode: row.salesMode as 'wholesale' | 'retail',
      incoterm: row.incoterm,
      lines: lines.map((line) => ({
        sku: line.sku,
        name: (line.snapshot as { name: string }).name,
        quantity: line.qty,
        unitAmountMinor: minor(line.unitPrice),
        totalAmountMinor: minor(line.unitPrice) * line.qty,
      })),
      subtotalMinor: kept.subtotalMinor,
      discountMinor: kept.discountMinor,
      shippingMinor: kept.shippingMinor,
      chargesCollectedMinor: kept.chargesCollectedMinor,
      dueOnDeliveryMinor: kept.dueOnDeliveryMinor,
      delivery: kept.delivery,
      documents: kept.documents,
      shippingAddress: kept.shippingAddress,
      billingAddress: kept.billingAddress,
      // Recalculée : une relance du paiement rouvre le délai.
      holdExpiresAt: new Date(row.placedAt!.getTime() + ORDER_HOLD_SECONDS * 1000).toISOString(),
      events: events.map((event) => ({
        status: event.toStatus as OrderStatus,
        at: event.occurredAt.toISOString(),
      })),
    };
  }

  /** Quand aucun total ferme n'est possible : la demande est enregistrée, rien n'est retenu. */
  async requestQuote(buyer: Buyer, input: QuoteRequestInput) {
    const key = `${buyer.userId}:${input.idempotencyKey}`;
    const find = () =>
      this.deps.db
        .select({ id: quoteRequest.id, number: quoteRequest.number })
        .from(quoteRequest)
        .where(eq(quoteRequest.idempotencyKey, key));
    const [same] = await find();
    if (same) return same;
    await rateLimit(this.deps.redis, `quote:${buyer.userId}`, RATE_LIMITS.quoteRequest);
    const {
      quote,
      lines,
      charges,
      cart: basket,
    } = await this.price(buyer, input.shippingAddress.country, null);
    if (quote.status === 'blocked') throw new ApiError('conflict');
    const [created] = await this.deps.db.transaction(async (tx) => {
      const rows = await tx
        .insert(quoteRequest)
        .values({
          number: sql`'DV-' || to_char(now(), 'YYYY') || '-'
          || lpad(nextval('quote_number_seq')::text, 6, '0')`,
          userId: buyer.userId,
          idempotencyKey: key,
          snapshot: {
            contactEmail: buyer.email,
            locale: buyer.locale,
            shippingAddress: input.shippingAddress,
            billingAddress: input.billingAddress ?? input.shippingAddress,
            note: input.note,
            currency: quote.currency,
            salesMode: basket.salesMode,
            subtotalMinor: quote.subtotalMinor,
            reasons: quote.reasons,
            charges,
            lines: lines.map((line) => ({
              variantId: line.variantId,
              sku: line.sku,
              name: line.name,
              quantity: line.quantity,
              unitAmountMinor: line.unitAmountMinor,
            })),
          },
        })
        .onConflictDoNothing()
        .returning({ id: quoteRequest.id, number: quoteRequest.number });
      const [made] = rows;
      if (made) {
        await emailUser(tx, buyer.userId, 'quote_received', `quote_received:${made.id}`, {
          path: `devis/${made.id}`,
          reference: made.number,
        });
      }
      return rows;
    });
    return created ?? (await find())[0]!;
  }

  /** `userId` absent : vue de l'équipe commerciale. */
  async quoteRequests(userId?: string) {
    const rows = await this.deps.db
      .select({
        id: quoteRequest.id,
        number: quoteRequest.number,
        status: effectiveStatus,
        snapshot: quoteRequest.snapshot,
        createdAt: quoteRequest.createdAt,
      })
      .from(quoteRequest)
      .where(userId === undefined ? undefined : eq(quoteRequest.userId, userId))
      .orderBy(desc(quoteRequest.createdAt))
      .limit(100);
    return rows.map((row) => {
      const kept = row.snapshot as { shippingAddress: Address; lines: unknown[] };
      return {
        id: row.id,
        number: row.number,
        status: row.status,
        country: kept.shippingAddress.country,
        createdAt: row.createdAt.toISOString(),
        items: kept.lines.length,
      };
    });
  }
}

function summary(row: typeof orders.$inferSelect) {
  return {
    id: row.id,
    number: row.number,
    status: row.status as OrderStatus,
    currency: row.currency,
    totalMinor: numericToMinor(row.totalAmount, row.currency),
    createdAt: row.createdAt.toISOString(),
  };
}
