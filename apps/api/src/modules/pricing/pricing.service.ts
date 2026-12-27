import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import {
  adminActionApproval,
  appendOutboxEvent,
  businessAccount,
  customerPriceRule,
  priceTier,
  product,
  productVariant,
  type Database,
  type Transaction,
} from '@fanours/db';
import { resolvePurchaseRules, type SalesMode } from '@fanours/domain';
import {
  fromMinorUnits,
  multiplyMoney,
  numericToMinor,
  resolveUnitPrice,
  type CurrencyCode,
} from '@fanours/pricing';
import { writeAudit } from '../../common/audit.js';
import { assertCurrency } from '../../common/currency.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import { CatalogService } from '../catalog/catalog.service.js';
import type { PriceChange } from './contracts.js';

export interface QuoteInput {
  readonly productId: string;
  readonly variantId: string;
  readonly channel: SalesMode;
  readonly currency: CurrencyCode;
  readonly quantity: number;
  /** Compte authentifié côté serveur, jamais une valeur fournie par le navigateur. */
  readonly customerId?: string;
}

/** `now()` est la date de la transaction : la même pour la fermeture et l'ouverture. */
const current = (table: typeof priceTier | typeof customerPriceRule) =>
  and(lte(table.validFrom, sql`now()`), or(isNull(table.validTo), gt(table.validTo, sql`now()`)));

type GridScope = Pick<
  Extract<PriceChange, { action: 'replace_tiers' }>,
  'productId' | 'variantId' | 'channel' | 'currency'
>;

const openGrid = ({ productId, variantId, channel, currency }: GridScope) =>
  and(
    eq(priceTier.productId, productId),
    variantId === null ? isNull(priceTier.variantId) : eq(priceTier.variantId, variantId),
    eq(priceTier.channel, channel),
    eq(priceTier.currency, currency),
    current(priceTier),
  );

@Injectable()
export class PricingService {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(CatalogService) private readonly catalog: CatalogService,
  ) {}

  async tiers(productId: string, currency: CurrencyCode) {
    await assertCurrency(this.deps.db, currency);
    const activeVariants = this.deps.db
      .select({ id: productVariant.id })
      .from(productVariant)
      .where(and(eq(productVariant.productId, productId), eq(productVariant.isActive, true)));
    const rows = await this.deps.db
      .select()
      .from(priceTier)
      .where(
        and(
          eq(priceTier.productId, productId),
          eq(priceTier.currency, currency),
          or(isNull(priceTier.variantId), inArray(priceTier.variantId, activeVariants)),
          current(priceTier),
        ),
      )
      .orderBy(asc(priceTier.channel), asc(priceTier.minQty));
    return rows.map((row) => ({
      variantId: row.variantId,
      channel: row.channel as SalesMode,
      minQty: row.minQty,
      maxQty: row.maxQty,
      unitAmountMinor: numericToMinor(row.unitPrice, currency),
    }));
  }

  /** Seule source d'un prix : la fiche, le panier et la commande passent par ici. */
  async quote(input: QuoteInput) {
    const { productId, variantId, channel, currency, quantity } = input;
    const [found] = await this.deps.db
      .select({ product, variant: productVariant })
      .from(productVariant)
      .innerJoin(product, eq(product.id, productVariant.productId))
      .where(
        and(
          eq(product.id, productId),
          eq(productVariant.id, variantId),
          eq(productVariant.isActive, true),
          eq(product.status, 'published'),
        ),
      );
    if (!found) throw new ApiError('not_found');

    const rules = resolvePurchaseRules({
      salesModes: found.product.salesModes as SalesMode[],
      requestedMode: channel,
      moq: found.product.moq,
      orderMultiple: found.product.orderMultiple,
      variantMoq: found.variant.moq,
      variantOrderMultiple: found.variant.orderMultiple,
      quantity,
    });
    const refused = {
      allowed: false,
      nextValidQuantity: rules.nextValidQuantity,
      currency,
      unitAmountMinor: null,
      totalAmountMinor: null,
    };
    if (!rules.allowed) return { ...refused, reason: rules.reason };

    const all = (await this.tiers(productId, currency)).filter((t) => t.channel === channel);
    // La grille propre à la variante remplace celle du produit, sans mélange.
    const own = all.filter((t) => t.variantId === variantId);
    const grid = own.length > 0 ? own : all.filter((t) => t.variantId === null);
    const price = resolveUnitPrice(grid, quantity, await this.customerRules(input));
    if (!price) return { ...refused, reason: 'no_price' as const };

    const total = multiplyMoney({ amountMinor: price.unitAmountMinor, currency }, quantity);
    return {
      allowed: true,
      reason: null,
      nextValidQuantity: rules.nextValidQuantity,
      currency,
      unitAmountMinor: price.unitAmountMinor,
      totalAmountMinor: total.amountMinor,
    };
  }

  private async customerRules({ customerId, productId, variantId, currency }: QuoteInput) {
    if (customerId === undefined) return [];
    const rows = await this.deps.db
      .select()
      .from(customerPriceRule)
      .where(
        and(
          or(
            eq(customerPriceRule.customerId, customerId),
            // Le groupe ne vaut que tant que le dossier est approuvé.
            inArray(
              customerPriceRule.priceGroup,
              this.deps.db
                .select({ priceGroup: businessAccount.priceGroup })
                .from(businessAccount)
                .where(
                  and(
                    eq(businessAccount.userId, customerId),
                    eq(businessAccount.status, 'approved'),
                  ),
                ),
            ),
          ),
          eq(customerPriceRule.productId, productId),
          eq(customerPriceRule.currency, currency),
          or(isNull(customerPriceRule.variantId), eq(customerPriceRule.variantId, variantId)),
          current(customerPriceRule),
        ),
      );
    return rows.map((row) => ({
      group: row.priceGroup !== null,
      priority: row.priority,
      minQty: row.minQty,
      unitAmountMinor: row.unitPrice === null ? null : numericToMinor(row.unitPrice, currency),
      discountBps: row.discountBps,
    }));
  }

  /** La « version » de la grille : les identifiants de ses paliers ouverts. */
  async openTierIds(scope: GridScope, db: Database | Transaction = this.deps.db) {
    const rows = await db.select({ id: priceTier.id }).from(priceTier).where(openGrid(scope));
    return rows.map((row) => row.id).sort();
  }

  /** Minimum et multiple enregistrés ; la ligne du produit reste verrouillée jusqu'au commit. */
  async orderMinimum(
    scope: { productId: string; variantId: string | null },
    db: Database | Transaction = this.deps.db,
  ): Promise<{
    moq: number | null;
    orderMultiple: number | null;
    productMoq?: number;
    productOrderMultiple?: number;
    salesModes?: string[];
  }> {
    const [item] = await db
      .select({
        moq: product.moq,
        orderMultiple: product.orderMultiple,
        salesModes: product.salesModes,
      })
      .from(product)
      .where(eq(product.id, scope.productId))
      .for('update');
    if (!item) throw new ApiError('not_found');
    if (scope.variantId === null) return { ...item, salesModes: [...item.salesModes].sort() };
    const [variant] = await db
      .select({ moq: productVariant.moq, orderMultiple: productVariant.orderMultiple })
      .from(productVariant)
      .where(
        and(eq(productVariant.id, scope.variantId), eq(productVariant.productId, scope.productId)),
      );
    if (!variant) throw new ApiError('not_found');
    return { ...variant, productMoq: item.moq, productOrderMultiple: item.orderMultiple };
  }

  /** Ni le demandeur ni l'approbateur ne fixent leur propre prix. */
  private async assertNotBeneficiary(
    tx: Transaction,
    approvalId: string,
    target: { customerId: string | null; priceGroup: string | null },
  ) {
    const [approval] = await tx
      .select()
      .from(adminActionApproval)
      .where(eq(adminActionApproval.id, approvalId));
    const beneficiaries = target.priceGroup
      ? (
          await tx
            .select({ userId: businessAccount.userId })
            .from(businessAccount)
            .where(eq(businessAccount.priceGroup, target.priceGroup))
        ).map((row) => row.userId)
      : [target.customerId];
    if (beneficiaries.some((id) => id === approval?.requestedBy || id === approval?.approvedBy)) {
      throw new ApiError('self_approval_forbidden');
    }
  }

  /** Effet d'une demande approuvée, dans la transaction qui consomme l'approbation. */
  async apply(
    tx: Transaction,
    change: Exclude<PriceChange, { action: 'create_coupon' | 'update_coupon' }>,
    context: { approvalId: string; actorId: string; correlationId: string },
  ): Promise<void> {
    const { approvalId, correlationId } = context;
    const close = (table: typeof priceTier | typeof customerPriceRule) => ({
      validTo: sql`greatest(now(), ${table.validFrom})`,
      closedApprovalId: approvalId,
    });
    let productId: string;
    let before: unknown;

    if (change.action === 'end_customer_rule') {
      const [ended] = await tx
        .update(customerPriceRule)
        .set(close(customerPriceRule))
        .where(and(eq(customerPriceRule.id, change.ruleId), current(customerPriceRule)))
        .returning({ productId: customerPriceRule.productId });
      if (!ended) throw new ApiError('not_found');
      productId = ended.productId;
    } else if (change.action === 'set_order_minimum') {
      productId = change.productId;
      const now = await this.orderMinimum(change, tx);
      const { expected, moq, orderMultiple, salesModes, variantId } = change;
      // Une valeur changée depuis la demande ne doit pas être écrasée.
      if (
        now.moq !== expected?.moq ||
        now.orderMultiple !== expected.orderMultiple ||
        now.productMoq !== expected.productMoq ||
        now.productOrderMultiple !== expected.productOrderMultiple ||
        now.salesModes?.join() !== expected.salesModes?.join()
      ) {
        throw new ApiError('conflict');
      }
      before = { moq: now.moq, orderMultiple: now.orderMultiple, salesModes: now.salesModes };
      if (variantId === null) {
        await this.catalog.updateProduct(tx, productId, {
          moq: moq!,
          orderMultiple: orderMultiple!,
          ...(salesModes && { salesModes }),
        });
      } else {
        await this.catalog.updateVariant(tx, productId, variantId, { moq, orderMultiple });
      }
    } else if (change.action === 'customer_rule') {
      productId = change.productId;
      const code = change.currency;
      await assertCurrency(tx, code);
      const { unitAmountMinor, validTo } = change;
      await this.assertNotBeneficiary(tx, approvalId, change);
      await tx.insert(customerPriceRule).values({
        customerId: change.customerId,
        priceGroup: change.priceGroup,
        productId,
        variantId: change.variantId,
        currency: code,
        minQty: change.minQty,
        discountBps: change.discountBps,
        priority: change.priority,
        unitPrice: unitAmountMinor === null ? null : fromMinorUnits(unitAmountMinor, code),
        validTo: validTo === null ? null : new Date(validTo),
        approvalId,
      });
    } else {
      productId = change.productId;
      const code = change.currency;
      await assertCurrency(tx, code);
      const closed = await tx
        .update(priceTier)
        .set(close(priceTier))
        .where(openGrid(change))
        .returning({
          id: priceTier.id,
          minQty: priceTier.minQty,
          maxQty: priceTier.maxQty,
          unitPrice: priceTier.unitPrice,
        });
      // Une grille remplacée depuis la demande ne doit pas être écrasée.
      const closedIds = closed.map((row) => row.id).sort();
      if (closedIds.join() !== change.expectedTierIds?.join()) throw new ApiError('conflict');
      before = closed;
      await tx.insert(priceTier).values(
        change.tiers.map((t) => ({
          productId,
          variantId: change.variantId,
          channel: change.channel,
          currency: change.currency,
          minQty: t.minQty,
          maxQty: t.maxQty,
          unitPrice: fromMinorUnits(t.unitAmountMinor, code),
          approvalId,
        })),
      );
      const [item] = await tx
        .select({ status: product.status })
        .from(product)
        .where(eq(product.id, productId));
      if (item?.status === 'published') await this.catalog.assertPublishable(tx, productId);
    }

    await appendOutboxEvent(tx, {
      eventType: 'catalog.price_changed',
      aggregateType: 'product',
      aggregateId: productId,
      payload: { approvalId, action: change.action },
      correlationId,
      idempotencyKey: `price:${approvalId}`,
    });
    await writeAudit(tx, {
      action: change.action === 'set_order_minimum' ? 'product.minimum_changed' : 'price.changed',
      objectType: 'product',
      objectId: productId,
      actorId: context.actorId,
      correlationId,
      metadata: { before, after: change },
    });
  }
}
