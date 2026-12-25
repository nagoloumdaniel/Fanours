import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  cart,
  cartItem,
  inventoryItem,
  product,
  productTranslation,
  productVariant,
  type Transaction,
} from '@fanours/db';
import {
  MAX_CART_LINES,
  MAX_LINE_QUANTITY,
  resolvePurchaseRules,
  type SalesMode,
} from '@fanours/domain';
import { REFERENCE_CURRENCY } from '@fanours/pricing';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import type { CatalogLocale } from '../catalog/contracts.js';
import { FxService } from '../fx/fx.js';
import { PricingService } from '../pricing/pricing.service.js';
import type { CartNotice, CartView, LineIssue } from './contracts.js';

/** Qui regarde : un compte de la session, ou un invité reconnu par son cookie. */
export interface CartOwner {
  readonly userId: string | null;
  /** Empreinte du jeton du cookie, jamais un identifiant de panier. */
  readonly tokenHash: string | null;
}

export type CartRow = typeof cart.$inferSelect;

export interface CartLine {
  readonly id: string;
  readonly productId: string;
  readonly variantId: string;
  readonly sku: string;
  readonly slug: string;
  readonly name: string;
  readonly quantity: number;
  readonly unitAmountMinor: number | null;
  readonly totalAmountMinor: number | null;
  readonly moq: number;
  readonly orderMultiple: number;
  readonly grossWeightG: number;
  readonly issue: LineIssue | null;
  readonly priceChanged: boolean;
}

@Injectable()
export class CartService {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(PricingService) private readonly pricing: PricingService,
    @Inject(FxService) private readonly fx: FxService,
  ) {}

  /**
   * Le panier ouvert du visiteur. À la connexion, le panier invité est rattaché
   * au compte ou fusionné : la plus grande des deux quantités, jamais leur somme.
   */
  async find(owner: CartOwner): Promise<{ row: CartRow | undefined; merged: boolean }> {
    const { db } = this.deps;
    const guestFilter =
      owner.tokenHash === null
        ? undefined
        : and(eq(cart.tokenHash, owner.tokenHash), isNull(cart.userId), isNull(cart.closedAt));
    if (owner.userId === null) {
      const [row] = guestFilter ? await db.select().from(cart).where(guestFilter) : [];
      return { row, merged: false };
    }
    const userId = owner.userId;
    return db.transaction(async (tx) => {
      const [guest] = guestFilter
        ? await tx.select().from(cart).where(guestFilter).for('update')
        : [];
      const [mine] = await tx
        .select()
        .from(cart)
        .where(and(eq(cart.userId, userId), isNull(cart.closedAt)))
        .for('update');
      if (!guest) return { row: mine, merged: false };
      const items = await tx.select().from(cartItem).where(eq(cartItem.cartId, guest.id));
      if (!mine) {
        const [claimed] = await tx
          .update(cart)
          .set({ userId, tokenHash: null, updatedAt: new Date() })
          .where(eq(cart.id, guest.id))
          .returning();
        return { row: claimed, merged: items.length > 0 };
      }
      const kept = await tx.select().from(cartItem).where(eq(cartItem.cartId, mine.id));
      // Un panier vide prend le mode de vente de l'invité ; sinon le compte l'emporte.
      const salesMode = kept.length === 0 ? guest.salesMode : mine.salesMode;
      let room = MAX_CART_LINES - kept.length;
      for (const item of items) {
        const same = kept.find((line) => line.variantId === item.variantId);
        if (!same && room-- <= 0) continue;
        await this.put(
          tx,
          mine.id,
          item.variantId,
          Math.max(item.qty, same?.qty ?? 0),
          item.priceSnapshot,
        );
      }
      await tx.delete(cart).where(eq(cart.id, guest.id));
      await tx.update(cart).set({ salesMode }).where(eq(cart.id, mine.id));
      return { row: { ...mine, salesMode }, merged: items.length > 0 };
    });
  }

  async view(
    owner: CartOwner,
    locale: CatalogLocale,
    display?: string,
    notices: readonly CartNotice[] = [],
  ): Promise<CartView> {
    const { row, merged } = await this.find(owner);
    const lines = row ? await this.lines(row, owner.userId, locale) : [];
    const currency = row?.currency ?? REFERENCE_CURRENCY;
    const subtotalMinor = lines.reduce((sum, line) => sum + (line.totalAmountMinor ?? 0), 0);
    const converted = display
      ? await this.fx.display({ amountMinor: subtotalMinor, currency }, display)
      : null;
    return {
      salesMode: (row?.salesMode ?? 'wholesale') as SalesMode,
      currency,
      // Le poids sert au transport, pas à l'écran.
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      lines: lines.map(({ grossWeightG: _weight, ...line }) => line),
      subtotalMinor,
      display: converted?.isIndicative
        ? { currency: converted.display.currency, subtotalMinor: converted.display.amountMinor }
        : null,
      checkoutReady: lines.length > 0 && lines.every((line) => line.issue === null),
      notices: merged ? [...notices, 'merged'] : [...notices],
    };
  }

  /** Prix, règles et stock relus à chaque lecture : rien ne vient du navigateur. */
  async lines(row: CartRow, userId: string | null, locale: CatalogLocale): Promise<CartLine[]> {
    const { db } = this.deps;
    const items = await db
      .select({ item: cartItem, variant: productVariant, product })
      .from(cartItem)
      .innerJoin(productVariant, eq(productVariant.id, cartItem.variantId))
      .innerJoin(product, eq(product.id, productVariant.productId))
      .where(eq(cartItem.cartId, row.id))
      .orderBy(asc(cartItem.createdAt), asc(cartItem.id));
    if (items.length === 0) return [];
    const translations = await db
      .select()
      .from(productTranslation)
      .where(
        and(
          inArray(
            productTranslation.productId,
            items.map((found) => found.product.id),
          ),
          inArray(productTranslation.locale, [locale, 'fr-FR']),
        ),
      );

    const channel = row.salesMode as SalesMode;
    const lines: CartLine[] = [];
    // shortcut: un prix et un stock par ligne (50 au plus) ; grouper si le panier grossit.
    for (const { item, variant, product: sold } of items) {
      const names = translations.filter((t) => t.productId === sold.id);
      const name = names.find((t) => t.locale === locale) ?? names[0];
      const rules = resolvePurchaseRules({
        salesModes: sold.salesModes as SalesMode[],
        requestedMode: channel,
        moq: sold.moq,
        orderMultiple: sold.orderMultiple,
        variantMoq: variant.moq,
        variantOrderMultiple: variant.orderMultiple,
        quantity: item.qty,
      });
      let issue: LineIssue | null = rules.reason;
      let unit: number | null = null;
      let total: number | null = null;
      if (sold.status !== 'published' || !variant.isActive) issue = 'unavailable';
      else if (issue === null) {
        const quoted = await this.pricing.quote({
          productId: sold.id,
          variantId: variant.id,
          channel,
          currency: row.currency,
          quantity: item.qty,
          ...(userId === null ? {} : { customerId: userId }),
        });
        unit = quoted.unitAmountMinor;
        total = quoted.totalAmountMinor;
        if (!quoted.allowed) issue = quoted.reason ?? 'no_price';
        else if ((await this.largestStock(variant.id)) < item.qty) issue = 'insufficient_stock';
      }
      const before = (item.priceSnapshot as { unitAmountMinor?: number }).unitAmountMinor;
      lines.push({
        id: item.id,
        productId: sold.id,
        variantId: variant.id,
        sku: variant.sku,
        slug: name?.slug ?? '',
        name: name?.name ?? sold.sku,
        quantity: item.qty,
        unitAmountMinor: unit,
        totalAmountMinor: total,
        moq: rules.moq,
        orderMultiple: rules.orderMultiple,
        grossWeightG: variant.weightG ?? sold.grossWeightG,
        issue,
        priceChanged: unit !== null && before !== undefined && before !== unit,
      });
    }
    return lines;
  }

  /** Ajoute à la quantité déjà présente. Crée le panier au premier article. */
  async add(
    owner: CartOwner,
    input: { variantId: string; quantity: number; salesMode: SalesMode },
  ): Promise<{ notices: CartNotice[] }> {
    const row = (await this.find(owner)).row ?? (await this.create(owner, input.salesMode));
    return this.write(row.id, async (tx, current) => {
      const items = await tx.select().from(cartItem).where(eq(cartItem.cartId, current.id));
      // Un panier a un seul mode de vente : gros et détail ne se mélangent pas.
      if (items.length > 0 && current.salesMode !== input.salesMode) throw new ApiError('conflict');
      if (items.length === 0 && current.salesMode !== input.salesMode) {
        await tx.update(cart).set({ salesMode: input.salesMode }).where(eq(cart.id, current.id));
      }
      const same = items.find((item) => item.variantId === input.variantId);
      if (!same && items.length >= MAX_CART_LINES) throw new ApiError('validation_failed');
      return this.set(
        tx,
        owner,
        current,
        input.salesMode,
        input.variantId,
        (same?.qty ?? 0) + input.quantity,
      );
    });
  }

  /** La ligne doit être dans le panier du visiteur : sinon elle n'existe pas pour lui. */
  async update(owner: CartOwner, lineId: string, quantity: number) {
    const row = await this.owned(owner);
    return this.write(row.id, async (tx, current) => {
      const [item] = await tx
        .select()
        .from(cartItem)
        .where(and(eq(cartItem.id, lineId), eq(cartItem.cartId, current.id)));
      if (!item) throw new ApiError('not_found');
      const mode = current.salesMode as SalesMode;
      return this.set(tx, owner, current, mode, item.variantId, quantity);
    });
  }

  async remove(owner: CartOwner, lineId: string): Promise<void> {
    const row = await this.owned(owner);
    await this.write(row.id, async (tx, current) => {
      const removed = await tx
        .delete(cartItem)
        .where(and(eq(cartItem.id, lineId), eq(cartItem.cartId, current.id)))
        .returning({ id: cartItem.id });
      if (removed.length === 0) throw new ApiError('not_found');
      return { notices: [] };
    });
  }

  private async owned(owner: CartOwner): Promise<CartRow> {
    const { row } = await this.find(owner);
    if (!row) throw new ApiError('not_found');
    return row;
  }

  /** Verrou du panier : deux ajouts simultanés ne s'écrasent pas. */
  private write<T>(cartId: string, effect: (tx: Transaction, row: CartRow) => Promise<T>) {
    return this.deps.db.transaction(async (tx) => {
      const [row] = await tx.select().from(cart).where(eq(cart.id, cartId)).for('update');
      if (!row || row.closedAt !== null) throw new ApiError('conflict');
      const result = await effect(tx, row);
      await tx.update(cart).set({ updatedAt: new Date() }).where(eq(cart.id, cartId));
      return result;
    });
  }

  private async create(owner: CartOwner, salesMode: SalesMode): Promise<CartRow> {
    if (owner.userId === null && owner.tokenHash === null) throw new ApiError('validation_failed');
    const [created] = await this.deps.db
      .insert(cart)
      .values({
        userId: owner.userId,
        tokenHash: owner.userId === null ? owner.tokenHash : null,
        currency: REFERENCE_CURRENCY,
        salesMode,
      })
      .onConflictDoNothing()
      .returning();
    // Créé entre-temps par une requête parallèle.
    return created ?? (await this.owned(owner));
  }

  /** Quantité ramenée au minimum et au multiple, et signalée. */
  private async set(
    tx: Transaction,
    owner: CartOwner,
    row: CartRow,
    channel: SalesMode,
    variantId: string,
    wanted: number,
  ): Promise<{ notices: CartNotice[] }> {
    const [found] = await tx
      .select({ variant: productVariant, product })
      .from(productVariant)
      .innerJoin(product, eq(product.id, productVariant.productId))
      .where(
        and(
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
      quantity: wanted,
    });
    if (rules.reason === 'sales_mode_disabled' || rules.reason === 'invalid_quantity') {
      throw new ApiError('validation_failed');
    }
    const quantity = rules.allowed ? wanted : rules.nextValidQuantity;
    if (quantity > MAX_LINE_QUANTITY) throw new ApiError('validation_failed');
    const quoted = await this.pricing.quote({
      productId: found.product.id,
      variantId,
      channel,
      currency: row.currency,
      quantity,
      ...(owner.userId === null ? {} : { customerId: owner.userId }),
    });
    if (!quoted.allowed) throw new ApiError('validation_failed');
    await this.put(tx, row.id, variantId, quantity, { unitAmountMinor: quoted.unitAmountMinor });
    return { notices: quantity === wanted ? [] : ['quantity_adjusted'] };
  }

  private async put(
    tx: Transaction,
    cartId: string,
    variantId: string,
    qty: number,
    priceSnapshot: unknown,
  ): Promise<void> {
    await tx
      .insert(cartItem)
      .values({ cartId, variantId, qty, priceSnapshot, idempotencyKey: `${cartId}:${variantId}` })
      .onConflictDoUpdate({
        target: [cartItem.cartId, cartItem.variantId],
        set: { qty, priceSnapshot, updatedAt: new Date() },
      });
  }

  /** Une réservation tient dans un seul entrepôt : le plus fourni fait foi. */
  private async largestStock(variantId: string): Promise<number> {
    const [row] = await this.deps.db
      .select({
        most: sql<number>`coalesce(max(${inventoryItem.onHand} - ${inventoryItem.reserved}
          - ${inventoryItem.damaged} - ${inventoryItem.inQualityControl}
          - ${inventoryItem.safetyStock}), 0)::int`,
      })
      .from(inventoryItem)
      .where(eq(inventoryItem.variantId, variantId));
    return row!.most;
  }
}
