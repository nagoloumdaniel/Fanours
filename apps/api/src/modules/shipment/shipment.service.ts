// Remise au transporteur et suivi. Les contrôles douaniers passent avant tout appel.
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import {
  appendOutboxEvent,
  businessAccount,
  hsReview,
  notify,
  orderLine,
  orders,
  orderStatusEvent,
  product,
  productCompliance,
  productVariant,
  shipment,
  tradeCountry,
  trackingEvent,
  type Database,
  type Transaction,
} from '@fanours/db';
import { runDispatchChecks } from '@fanours/compliance';
import {
  findTransition,
  shipmentStatus,
  type OrderRole,
  type OrderStatus,
  type ShipmentStatus,
} from '@fanours/domain';
import { numericToMinor } from '@fanours/pricing';
import { DEFAULT_LOCALE, isLocale, type Locale } from '@fanours/i18n';
import { writeAudit } from '../../common/audit.js';
import { assertNotOwn } from '../../common/own-order.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import type { SessionContext } from '../auth/sessions.js';
import type { Address } from '../checkout/contracts.js';
import { ComplianceService } from '../compliance/compliance.service.js';
import { signedQuery, validLink } from '../payment/documents.js';
import type { DispatchBody } from './contracts.js';
import { OrderDocumentsService } from './order-documents.service.js';
import { dispatchInput, packParcels, paidValues, type DossierLine } from './dossier.js';
import {
  renderShipmentDocument,
  type ExportDocumentKind,
  type ExportDossier,
} from './export-documents.js';
import { shippingProviderFor, type CarrierEvent, type ShippingProvider } from './provider.js';

type OrderRow = typeof orders.$inferSelect;
type ShipmentRow = typeof shipment.$inferSelect;

interface Kept {
  readonly discountMinor: number;
  readonly delivery: { readonly minDays: number; readonly maxDays: number };
  readonly documents: readonly string[];
  readonly shippingMinor: number;
  readonly shippingAddress: Address;
  readonly charges?: readonly { readonly versionId?: string }[];
}

/** Marge tolérée sur l'horloge du transporteur. */
const CLOCK_SKEW_MS = 5 * 60_000;
const day = (from: Date, days: number) =>
  new Date(from.getTime() + days * 86_400_000).toISOString().slice(0, 10);

/** État de commande visé par un état d'envoi, et le chemin codifié pour l'atteindre. */
const TARGET: Partial<Record<ShipmentStatus, OrderStatus>> = {
  in_transit: 'in_transit',
  out_for_delivery: 'in_transit',
  customs_hold: 'customs_action_required',
  action_required: 'customs_action_required',
  delivered: 'delivered',
};
function nextStep(from: OrderStatus, to: OrderStatus): string | null {
  if (from === to) return null;
  if (from === 'shipped') return 'T16';
  if (from === 'customs_action_required') return 'T18';
  if (from === 'in_transit') return to === 'delivered' ? 'T19' : 'T17';
  return null;
}

const FULFILMENT: readonly OrderStatus[] = [
  'paid',
  'awaiting_review',
  'confirmed',
  'processing',
  'shipped',
  'in_transit',
  'customs_action_required',
  'delivered',
];

const ref = (id: string, kind: ExportDocumentKind, locale: Locale) =>
  `shipment:${id}:${kind}:${locale}`;

@Injectable()
export class ShipmentService {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(OrderDocumentsService) private readonly documents: OrderDocumentsService,
  ) {}

  /** Une commande payée est revue par une personne avant d'être préparée. */
  async confirm(actor: SessionContext, orderId: string, correlationId: string): Promise<void> {
    const role = actor.roles.find((r) => r === 'order_manager' || r === 'compliance_manager') as
      | OrderRole
      | undefined;
    if (!role) throw new ApiError('forbidden');
    await this.deps.db.transaction(async (tx) => {
      let order = await this.lock(tx, orderId);
      assertNotOwn(actor.userId, order.userId);
      if (order.status === 'paid')
        order = await this.move(tx, order, 'T06', 'system', correlationId);
      if (order.status !== 'awaiting_review') throw new ApiError('conflict');
      await this.move(tx, order, 'T07', 'admin', correlationId, actor.userId);
      await notify(
        tx,
        order,
        'order_confirmed',
        `order_confirmed:${orderId}`,
        numericToMinor(order.totalAmount, order.currency),
      );
      await writeAudit(tx, {
        action: 'order.confirmed',
        objectType: 'order',
        objectId: orderId,
        actorId: actor.userId,
        correlationId,
      });
    });
  }

  async dispatch(
    actor: SessionContext,
    orderId: string,
    input: DispatchBody,
    correlationId: string,
  ): Promise<{ id: string }> {
    if (!actor.roles.includes('logistics_operator')) throw new ApiError('forbidden');
    const provider = this.provider();
    try {
      return await this.deps.db.transaction(async (tx) => {
        let order = await this.lock(tx, orderId);
        assertNotOwn(actor.userId, order.userId);
        if (order.status !== 'confirmed' && order.status !== 'processing') {
          throw new ApiError('conflict');
        }
        const dossier = await this.dossier(tx, order, input, correlationId);
        // Même référence, même envoi : un rejeu après un échec n'en crée pas un second.
        // shortcut: appel dans la transaction, sans réseau en bac à sable ; un vrai
        // transporteur passera par l'outbox.
        const { trackingNumber } = await provider.createShipment({ reference: order.number });
        const kept = order.snapshot as Kept;
        const now = new Date();
        const [created] = await tx
          .insert(shipment)
          .values({
            orderId,
            carrier: provider.name,
            trackingNumber,
            dossier: { ...dossier, sandbox: provider.isSandbox },
            estimatedFrom: day(now, kept.delivery.minDays),
            estimatedTo: day(now, kept.delivery.maxDays),
            createdBy: actor.userId,
          })
          .returning({ id: shipment.id });
        const by = actor.userId;
        if (order.status === 'confirmed') {
          order = await this.move(tx, order, 'T09', 'admin', correlationId, by);
        }
        await this.move(tx, order, 'T12', 'admin', correlationId, by);
        const id = created!.id;
        await notify(
          tx,
          order,
          'shipment_dispatched',
          `shipment_dispatched:${id}`,
          numericToMinor(order.totalAmount, order.currency),
        );
        await appendOutboxEvent(tx, {
          eventType: 'shipment.dispatched',
          aggregateType: 'shipment',
          aggregateId: id,
          payload: { orderId },
          correlationId,
          idempotencyKey: `shipment.dispatched:${id}`,
        });
        await writeAudit(tx, {
          action: 'shipment.dispatched',
          objectType: 'shipment',
          objectId: id,
          actorId: by,
          correlationId,
        });
        return { id };
      });
    } catch (error) {
      // Un refus laisse une trace, hors de la transaction annulée.
      if (error instanceof ApiError && error.code === 'dispatch_blocked') {
        await writeAudit(this.deps.db, {
          action: 'shipment.blocked',
          objectType: 'order',
          objectId: orderId,
          actorId: actor.userId,
          result: 'denied',
          correlationId,
          metadata: { findings: Object.keys(error.details ?? {}) },
        });
      }
      throw error;
    }
  }

  /** Dossier figé, ou refus qui nomme chaque point bloquant. */
  private async dossier(
    tx: Transaction,
    order: OrderRow,
    input: DispatchBody,
    correlationId: string,
  ) {
    const kept = order.snapshot as Kept;
    const currency = order.currency;
    const { lines, requiredDocuments } = await this.lines(tx, order);
    const parcels = packParcels(lines, input.packages);
    if (!parcels) throw new ApiError('validation_failed');

    const country = order.destinationCountry;
    const compliance = new ComplianceService({ ...this.deps, db: tx });
    const assessed = await compliance.assess({
      countryCode: country,
      currency,
      salesMode: order.salesMode,
      incoterm: order.incoterm,
      shippingMinor: kept.shippingMinor,
      lines: lines.map((line) => ({
        productId: line.productId,
        variantId: line.variantId,
        goodsMinor: line.valueMinor,
        quantity: line.quantity,
      })),
      correlationId,
    });
    const paid = lines.reduce((sum, line) => sum + line.valueMinor, 0);
    const provided = await this.documents.validated(tx, order.id);
    const required = [
      ...new Set([
        ...kept.documents,
        ...assessed.documents,
        ...requiredDocuments,
        ...(assessed.reasons.includes('license_required') ? ['import_license'] : []),
      ]),
    ];
    const findings: { code: string; relatedIds: readonly string[] }[] = runDispatchChecks(
      dispatchInput(lines, parcels, {
        thresholdMinor: await this.threshold(compliance, country, currency, paid),
        requiredDocuments: required,
        providedDocuments: provided.map((document) => document.name),
        prohibitedProductIds:
          assessed.status === 'blocked' ? lines.map((line) => line.productId) : [],
      }),
    ).filter((finding) => finding.severity === 'blocker');

    const [profile] = await tx
      .select({ required: tradeCountry.taxIdRequired })
      .from(tradeCountry)
      .where(eq(tradeCountry.code, country));
    const [company] = await tx
      .select({ name: businessAccount.legalName, taxId: businessAccount.taxId })
      .from(businessAccount)
      .where(and(eq(businessAccount.userId, order.userId), eq(businessAccount.status, 'approved')));
    if (profile?.required && !company?.taxId) {
      findings.push({ code: 'importer_tax_id_missing', relatedIds: [order.id] });
    }
    if (findings.length > 0) {
      throw new ApiError(
        'dispatch_blocked',
        undefined,
        Object.fromEntries(findings.map((f) => [f.code, f.relatedIds.join(',')])),
      );
    }

    const to = kept.shippingAddress;
    const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
    return {
      orderNumber: order.number,
      currency,
      incoterm: order.incoterm,
      exporter: input.exporter,
      declarant: input.declarant,
      importer: {
        name: company?.name ?? to.company ?? to.recipient,
        address: [to.recipient, to.line1, to.line2, to.postalCode, to.city]
          .filter(Boolean)
          .join(', '),
        country: to.country,
        taxId: company?.taxId ?? null,
      },
      lines,
      packages: parcels,
      totalValueMinor: paid,
      shippingMinor: kept.shippingMinor,
      netWeightG: sum(lines.map((line) => line.netWeightG)),
      grossWeightG: sum(parcels.map((parcel) => parcel.weightG)),
      attestedDocuments: provided,
      ruleVersionIds: assessed.components.map((component) => component.versionId),
      declaredAt: new Date().toISOString(),
    };
  }

  private async lines(tx: Transaction, order: OrderRow) {
    const rows = await tx
      .select({ line: orderLine, product, weightG: productVariant.weightG })
      .from(orderLine)
      .innerJoin(productVariant, eq(productVariant.id, orderLine.variantId))
      .innerJoin(product, eq(product.id, productVariant.productId))
      .where(eq(orderLine.orderId, order.id))
      .orderBy(asc(orderLine.sku));
    const sheets = await tx
      .select()
      .from(productCompliance)
      .where(
        inArray(
          productCompliance.productId,
          rows.map((row) => row.product.id),
        ),
      );
    const reviews = await tx
      .select()
      .from(hsReview)
      .where(
        and(
          eq(hsReview.status, 'confirmed'),
          inArray(
            hsReview.productId,
            rows.map((row) => row.product.id),
          ),
        ),
      )
      .orderBy(desc(hsReview.reviewedAt));
    const values = paidValues(
      rows.map(({ line }) => numericToMinor(line.lineTotal, order.currency)),
      (order.snapshot as Kept).discountMinor,
    );
    const documents = new Set<string>();
    const lines = rows.map(({ line, product: item, weightG }, index) => {
      const own = sheets.filter((sheet) => sheet.productId === item.id);
      const variant = own.find((sheet) => sheet.variantId === line.variantId);
      const general = own.find((sheet) => sheet.variantId === null);
      for (const sheet of [variant, general]) {
        for (const name of sheet?.requiredDocuments ?? []) documents.add(name);
      }
      for (const name of item.requiredDocuments) documents.add(name);
      // Seul un code confirmé à deux personnes compte ; une fiche qui en porte un
      // autre depuis doit repasser en revue.
      const codes = reviews.filter((review) => review.productId === item.id);
      const confirmed = (
        codes.find((review) => review.variantId === line.variantId) ??
        codes.find((review) => review.variantId === null)
      )?.hsCode;
      const current = variant?.hsCodeValidated ?? general?.hsCodeValidated;
      return {
        orderLineId: line.id,
        productId: item.id,
        variantId: line.variantId,
        sku: line.sku,
        description: (line.snapshot as { name: string }).name,
        quantity: line.qty,
        valueMinor: values[index]!,
        netWeightG: (weightG ?? item.netWeightG) * line.qty,
        hsCode: confirmed && (!current || current === confirmed) ? confirmed : null,
        origin: variant?.originCountry ?? general?.originCountry ?? item.originCountry,
      } satisfies DossierLine & { variantId: string };
    });
    return { lines, requiredDocuments: [...documents] };
  }

  /**
   * Seuil d'exonération en vigueur le plus haut sous la valeur payée : le
   * fractionnement se juge contre lui. shortcut: les seuils d'une autre devise ne sont
   * pas comparés, faute de conversion opposable.
   */
  private async threshold(
    compliance: ComplianceService,
    country: string,
    currency: string,
    paid: number,
  ): Promise<number | null> {
    const now = new Date();
    const below = (await compliance.rules(country))
      .filter((rule) => rule.isActive)
      .flatMap((rule) => rule.versions)
      .filter((v) => v.validFrom <= now && (v.validTo === null || v.validTo > now))
      .flatMap((v) =>
        v.currency === currency && v.thresholdMinor !== null && v.thresholdMinor < paid
          ? [v.thresholdMinor]
          : [],
      );
    return below.length > 0 ? Math.max(...below) : null;
  }

  /** Message signé du transporteur : trace, état recalculé et commande, d'un bloc. */
  async receive(rawBody: string, header: string | undefined, correlationId: string) {
    const provider = this.provider();
    const event = provider.verifyWebhook(rawBody, header);
    if (!event) throw new ApiError('unauthenticated');
    return this.apply(provider, event, correlationId);
  }

  private async apply(provider: ShippingProvider, event: CarrierEvent, correlationId: string) {
    const occurredAt = new Date(event.occurredAt);
    if (occurredAt.getTime() > Date.now() + CLOCK_SKEW_MS) {
      throw new ApiError('validation_failed');
    }
    return this.deps.db.transaction(async (tx) => {
      const [known] = await tx
        .select({ id: shipment.id, orderId: shipment.orderId })
        .from(shipment)
        .where(
          and(
            eq(shipment.carrier, provider.name),
            eq(shipment.trackingNumber, event.trackingNumber),
          ),
        );
      if (!known) throw new ApiError('not_found');
      // Commande puis envoi : même ordre de verrouillage partout.
      let order = await this.lock(tx, known.orderId);
      const [current] = await tx
        .select()
        .from(shipment)
        .where(eq(shipment.id, known.id))
        .for('update');
      const [recorded] = await tx
        .insert(trackingEvent)
        .values({
          shipmentId: known.id,
          providerEventId: event.id,
          status: event.status,
          occurredAt,
          location: event.location ?? null,
        })
        .onConflictDoNothing()
        .returning({ id: trackingEvent.id });
      if (!recorded) return { received: true as const, duplicate: true };

      const status = shipmentStatus(
        (await this.events(tx, known.id)).map((row) => ({
          status: row.status as ShipmentStatus,
          occurredAt: row.occurredAt,
        })),
      );
      if (status === current!.status) return { received: true as const, duplicate: false };
      await tx
        .update(shipment)
        .set({ status, updatedAt: new Date() })
        .where(eq(shipment.id, known.id));
      const target = TARGET[status];
      if (target) {
        for (;;) {
          const step = nextStep(order.status as OrderStatus, target);
          // Commande annulée, remboursée ou close : le suivi ne la rouvre pas.
          if (
            !step ||
            !['shipped', 'in_transit', 'customs_action_required'].includes(order.status)
          ) {
            break;
          }
          order = await this.move(tx, order, step, 'provider', correlationId);
        }
      }
      const told =
        status === 'delivered'
          ? 'shipment_delivered'
          : TARGET[status] === 'customs_action_required'
            ? 'shipment_action_required'
            : 'shipment_updated';
      await notify(
        tx,
        order,
        told,
        told === 'shipment_delivered' ? `${told}:${known.id}` : `${told}:${recorded.id}`,
        numericToMinor(order.totalAmount, order.currency),
      );
      await appendOutboxEvent(tx, {
        eventType: 'shipment.status_changed',
        aggregateType: 'shipment',
        aggregateId: known.id,
        payload: { orderId: order.id, status },
        correlationId,
        idempotencyKey: `shipment.status:${recorded.id}`,
      });
      return { received: true as const, duplicate: false };
    });
  }

  /** Bac à sable : l'équipe joue le transporteur, par le même chemin qu'un message. */
  async simulate(
    actorId: string,
    shipmentId: string,
    input: { status: ShipmentStatus; location?: string | undefined },
    correlationId: string,
  ): Promise<void> {
    const provider = this.provider();
    if (!provider.isSandbox) throw new ApiError('not_found');
    const [found] = await this.deps.db
      .select({ trackingNumber: shipment.trackingNumber, buyerId: orders.userId })
      .from(shipment)
      .innerJoin(orders, eq(orders.id, shipment.orderId))
      .where(eq(shipment.id, shipmentId));
    if (!found) throw new ApiError('not_found');
    assertNotOwn(actorId, found.buyerId);
    await this.apply(
      provider,
      {
        id: `sbx-${crypto.randomUUID()}`,
        trackingNumber: found.trackingNumber,
        status: input.status,
        occurredAt: new Date().toISOString(),
        ...(input.location === undefined ? {} : { location: input.location }),
      },
      correlationId,
    );
    await writeAudit(this.deps.db, {
      action: 'shipment.simulated',
      objectType: 'shipment',
      objectId: shipmentId,
      actorId,
      correlationId,
      metadata: { status: input.status },
    });
  }

  /** Commandes à préparer ou en route, les plus anciennes en tête. */
  async board() {
    const rows = await this.deps.db
      .select({
        orderId: orders.id,
        number: orders.number,
        status: orders.status,
        country: orders.destinationCountry,
        createdAt: orders.createdAt,
        trackingNumber: shipment.trackingNumber,
        shipmentStatus: shipment.status,
      })
      .from(orders)
      .leftJoin(shipment, eq(shipment.orderId, orders.id))
      .where(inArray(orders.status, [...FULFILMENT]))
      .orderBy(asc(orders.createdAt))
      .limit(200);
    return rows.map((row) => ({
      ...row,
      createdAt: row.createdAt.toISOString(),
      shipmentStatus: row.shipmentStatus as ShipmentStatus | null,
    }));
  }

  async summary(orderId: string) {
    const [order] = await this.deps.db.select().from(orders).where(eq(orders.id, orderId));
    if (!order) throw new ApiError('not_found');
    return {
      number: order.number,
      status: order.status as OrderStatus,
      country: order.destinationCountry,
      incoterm: order.incoterm,
    };
  }

  /** `userId` présent : la commande doit être à cette personne. */
  async view(orderId: string, userId?: string) {
    const [order] = await this.deps.db
      .select()
      .from(orders)
      .where(
        and(eq(orders.id, orderId), userId === undefined ? undefined : eq(orders.userId, userId)),
      );
    if (!order) throw new ApiError('not_found');
    const [found] = await this.deps.db.select().from(shipment).where(eq(shipment.orderId, orderId));
    const lines = await this.deps.db
      .select()
      .from(orderLine)
      .where(eq(orderLine.orderId, orderId))
      .orderBy(asc(orderLine.sku));
    return {
      lines: lines.map((line) => ({
        orderLineId: line.id,
        sku: line.sku,
        name: (line.snapshot as { name: string }).name,
        quantity: line.qty,
      })),
      shipment: found ? await this.tracked(found) : null,
    };
  }

  /** Lien de cinq minutes vers un document du dossier figé. */
  async documentLink(
    orderId: string,
    kind: ExportDocumentKind,
    locale: Locale | undefined,
    actor: { userId: string; buyer: boolean; correlationId: string },
  ): Promise<{ url: string }> {
    const [found] = await this.deps.db
      .select({ id: shipment.id, snapshot: orders.snapshot })
      .from(shipment)
      .innerJoin(orders, eq(orders.id, shipment.orderId))
      .where(
        and(eq(orders.id, orderId), actor.buyer ? eq(orders.userId, actor.userId) : undefined),
      );
    if (!found) throw new ApiError('not_found');
    await writeAudit(this.deps.db, {
      action: 'shipment_document.link_created',
      objectType: 'shipment',
      objectId: found.id,
      actorId: actor.userId,
      correlationId: actor.correlationId,
      metadata: { kind },
    });
    const kept = (found.snapshot as { locale: string }).locale;
    const language = locale ?? (isLocale(kept) ? kept : DEFAULT_LOCALE);
    const signed = signedQuery(this.deps.config.sessionSecret, ref(found.id, kind, language));
    return { url: `/v1/shipment-documents/${found.id}/${kind}/${language}?${signed}` };
  }

  /** La signature tient lieu de session. Rien n'est écrit : le dossier est immuable. */
  async document(
    id: string,
    kind: ExportDocumentKind,
    locale: Locale,
    expires: number,
    signature: string,
  ) {
    const { sessionSecret } = this.deps.config;
    if (!validLink(sessionSecret, ref(id, kind, locale), expires, signature)) {
      throw new ApiError('not_found');
    }
    const [row] = await this.deps.db.select().from(shipment).where(eq(shipment.id, id));
    if (!row) throw new ApiError('not_found');
    const dossier = row.dossier as ExportDossier;
    return {
      content: await renderShipmentDocument(kind, dossier, locale),
      fileName: `${kind}-${dossier.orderNumber}.pdf`,
    };
  }

  private async tracked(row: ShipmentRow) {
    const events = await this.events(this.deps.db, row.id);
    return {
      id: row.id,
      carrier: row.carrier,
      trackingNumber: row.trackingNumber,
      status: row.status as ShipmentStatus,
      sandbox: (row.dossier as { sandbox: boolean }).sandbox,
      estimatedFrom: row.estimatedFrom,
      estimatedTo: row.estimatedTo,
      events: events.map((event) => ({
        status: event.status as ShipmentStatus,
        at: event.occurredAt.toISOString(),
        location: event.location,
      })),
      dossier: row.dossier as Record<string, unknown>,
    };
  }

  private events(db: Database | Transaction, shipmentId: string) {
    return db
      .select()
      .from(trackingEvent)
      .where(eq(trackingEvent.shipmentId, shipmentId))
      .orderBy(asc(trackingEvent.occurredAt), asc(trackingEvent.receivedAt));
  }

  private provider(): ShippingProvider {
    const provider = shippingProviderFor(this.deps.config);
    if (!provider) throw new ApiError('upstream_unavailable');
    return provider;
  }

  private async lock(tx: Transaction, id: string): Promise<OrderRow> {
    const [order] = await tx.select().from(orders).where(eq(orders.id, id)).for('update');
    if (!order) throw new ApiError('not_found');
    return order;
  }

  /** Transition codifiée, avec sa trace. La commande est déjà verrouillée. */
  private async move(
    tx: Transaction,
    order: OrderRow,
    transitionId: string,
    actorType: 'admin' | 'system' | 'provider',
    correlationId: string,
    actorId?: string,
  ): Promise<OrderRow> {
    const transition = findTransition(transitionId);
    if (transition.from !== (order.status as OrderStatus)) throw new ApiError('conflict');
    await tx
      .update(orders)
      .set({ status: transition.to, updatedAt: new Date() })
      .where(eq(orders.id, order.id));
    await tx.insert(orderStatusEvent).values({
      orderId: order.id,
      fromStatus: transition.from,
      toStatus: transition.to,
      actorType,
      actorId: actorId ?? null,
      correlationId,
    });
    return { ...order, status: transition.to };
  }
}
