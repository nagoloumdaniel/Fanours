import { Inject, Injectable } from '@nestjs/common';
import { and, count, desc, eq, isNull, like, sql } from 'drizzle-orm';
import {
  appendOutboxEvent,
  coupon,
  couponRedemption,
  releaseCoupon,
  type Database,
  type Transaction,
} from '@fanours/db';
import { fromMinorUnits, numericToMinor, type CurrencyCode } from '@fanours/pricing';
import { writeAudit } from '../../common/audit.js';
import { assertCurrency } from '../../common/currency.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import type { PriceChange } from '../pricing/contracts.js';

export type CouponChange = Extract<PriceChange, { action: 'create_coupon' | 'update_coupon' }>;

export type CouponResult =
  | { readonly valid: true; readonly couponId: string; readonly discountMinor: number }
  | { readonly valid: false; readonly reason: 'invalid'; readonly discountMinor: 0 };

const refused = (): CouponResult => ({
  valid: false,
  reason: 'invalid',
  discountMinor: 0,
});

/**
 * La remise sur un sous-total hors taxes. Un code inconnu, inactif, hors
 * période, épuisé, d'une autre devise ou sous son minimum donne la même
 * réponse : pas d'énumération.
 */
export function discountFor(
  row: typeof coupon.$inferSelect | undefined,
  subtotalMinor: number,
  currency: CurrencyCode,
  now = new Date(),
): CouponResult {
  if (
    !row?.isActive ||
    (row.startsAt !== null && row.startsAt > now) ||
    (row.endsAt !== null && row.endsAt <= now) ||
    (row.maxRedemptions !== null && row.redeemedCount >= row.maxRedemptions) ||
    (row.currency !== null && row.currency !== currency)
  ) {
    return refused();
  }
  if (row.minAmount !== null && subtotalMinor < numericToMinor(row.minAmount, currency)) {
    return refused();
  }
  const raw =
    row.kind === 'percent'
      ? Number((BigInt(subtotalMinor) * BigInt(row.percentBps!) + 5_000n) / 10_000n)
      : numericToMinor(row.amount!, currency);
  return { valid: true, couponId: row.id, discountMinor: Math.min(raw, subtotalMinor) };
}

@Injectable()
export class CouponsService {
  constructor(@Inject(DEPS) private readonly deps: AppDeps) {}

  async evaluate(
    code: string,
    subtotalMinor: number,
    currency: CurrencyCode,
    userId?: string,
    db: Database | Transaction = this.deps.db,
  ): Promise<CouponResult> {
    const [row] = await db.select().from(coupon).where(eq(coupon.code, code));
    if (row && userId !== undefined && (await this.alreadyUsed(db, row.id, userId))) {
      return refused();
    }
    return discountFor(row, subtotalMinor, currency);
  }

  /** Un seul usage actif par compte ; un usage rendu ne compte plus. */
  private async alreadyUsed(db: Database | Transaction, couponId: string, userId: string) {
    const [found] = await db
      .select({ orderId: couponRedemption.orderId })
      .from(couponRedemption)
      .where(
        and(
          eq(couponRedemption.couponId, couponId),
          eq(couponRedemption.userId, userId),
          isNull(couponRedemption.releasedAt),
        ),
      )
      .limit(1);
    return found !== undefined;
  }

  /**
   * À appeler dans la transaction qui crée la commande. Le verrou rend la limite
   * d'usage exacte, et une commande ne consomme qu'une fois.
   */
  async redeem(
    tx: Transaction,
    input: {
      code: string;
      orderId: string;
      userId: string;
      subtotalMinor: number;
      currency: CurrencyCode;
    },
  ): Promise<CouponResult> {
    const [row] = await tx.select().from(coupon).where(eq(coupon.code, input.code)).for('update');
    const [same] = await tx
      .select()
      .from(couponRedemption)
      .where(eq(couponRedemption.orderId, input.orderId));
    if (same) {
      if (same.couponId !== row?.id || same.releasedAt !== null) throw new ApiError('conflict');
      return {
        valid: true,
        couponId: same.couponId,
        discountMinor: numericToMinor(same.amount, same.currency),
      };
    }
    const result = discountFor(row, input.subtotalMinor, input.currency);
    if (!result.valid) return result;
    if (await this.alreadyUsed(tx, result.couponId, input.userId)) return refused();
    await tx
      .update(coupon)
      .set({ redeemedCount: sql`${coupon.redeemedCount} + 1` })
      .where(eq(coupon.id, result.couponId));
    await tx.insert(couponRedemption).values({
      orderId: input.orderId,
      couponId: result.couponId,
      userId: input.userId,
      amount: fromMinorUnits(result.discountMinor, input.currency),
      currency: input.currency,
    });
    return result;
  }

  /** Nouvel essai de paiement : l'usage rendu est repris, aux mêmes conditions. */
  async reclaim(tx: Transaction, orderId: string): Promise<void> {
    const [used] = await tx
      .select()
      .from(couponRedemption)
      .where(eq(couponRedemption.orderId, orderId));
    if (!used?.releasedAt) throw new ApiError('conflict');
    const [row] = await tx.select().from(coupon).where(eq(coupon.id, used.couponId)).for('update');
    // Reprise sur une autre commande entre-temps : un seul usage actif par compte.
    if (await this.alreadyUsed(tx, used.couponId, used.userId)) throw new ApiError('coupon_used');
    // La remise est déjà figée dans la commande : seuls l'état et la limite comptent ici.
    const usable = discountFor(row, Number.MAX_SAFE_INTEGER, used.currency);
    if (!usable.valid) throw new ApiError('conflict');
    await tx
      .update(coupon)
      .set({ redeemedCount: sql`${coupon.redeemedCount} + 1` })
      .where(eq(coupon.id, used.couponId));
    await tx
      .update(couponRedemption)
      .set({ releasedAt: null })
      .where(eq(couponRedemption.orderId, orderId));
  }

  /** Commande annulée ou paiement abandonné : l'usage est rendu, une seule fois. */
  release(tx: Transaction, orderId: string): Promise<boolean> {
    return releaseCoupon(tx, orderId);
  }

  async list({
    search,
    page,
    limit,
  }: {
    search?: string | undefined;
    page: number;
    limit: number;
  }) {
    // `%`, `_` et `\` sont pris à la lettre.
    const filter = search
      ? like(coupon.code, `%${search.toUpperCase().replace(/[\\%_]/g, '\\$&')}%`)
      : undefined;
    const [total] = await this.deps.db.select({ n: count() }).from(coupon).where(filter);
    const rows = await this.deps.db
      .select()
      .from(coupon)
      .where(filter)
      .orderBy(desc(coupon.createdAt), desc(coupon.id))
      .limit(limit)
      .offset((page - 1) * limit);
    return { items: rows, total: total!.n, page, limit };
  }

  /** Geste d'urgence : une seule personne suffit, le prix ne peut que remonter. */
  async disable(tx: Transaction, id: string): Promise<{ id: string }> {
    const [updated] = await tx
      .update(coupon)
      .set({ isActive: false, revision: sql`${coupon.revision} + 1`, updatedAt: new Date() })
      .where(and(eq(coupon.id, id), eq(coupon.isActive, true)))
      .returning({ id: coupon.id });
    if (!updated) throw new ApiError('not_found');
    return updated;
  }

  /** Effet d'une demande approuvée, dans la transaction qui consomme l'approbation. */
  async apply(
    tx: Transaction,
    change: CouponChange,
    context: { approvalId: string; actorId: string; correlationId: string },
  ): Promise<void> {
    const { approvalId, correlationId } = context;
    const { currency, amountMinor, minAmountMinor, startsAt, endsAt } = change;
    if (currency !== null) await assertCurrency(tx, currency);
    else if (amountMinor !== null || minAmountMinor !== null) {
      throw new ApiError('validation_failed');
    }
    const decimal = (value: number | null) =>
      value === null || currency === null ? null : fromMinorUnits(value, currency);
    const values = {
      code: change.code,
      kind: change.kind,
      percentBps: change.percentBps,
      amount: decimal(amountMinor),
      currency,
      minAmount: decimal(minAmountMinor),
      startsAt: startsAt === null ? null : new Date(startsAt),
      endsAt: endsAt === null ? null : new Date(endsAt),
      maxRedemptions: change.maxRedemptions,
    };

    let id: string;
    let before: unknown;
    if (change.action === 'create_coupon') {
      const [created] = await tx
        .insert(coupon)
        .values({ ...values, approvalId })
        .returning({ id: coupon.id });
      id = created!.id;
    } else {
      id = change.couponId;
      const [current] = await tx.select().from(coupon).where(eq(coupon.id, id)).for('update');
      if (!current) throw new ApiError('not_found');
      if (current.revision !== change.expectedRevision) throw new ApiError('conflict');
      before = current;
      await tx
        .update(coupon)
        .set({
          ...values,
          isActive: change.isActive,
          revision: current.revision + 1,
          closedApprovalId: approvalId,
          updatedAt: new Date(),
        })
        .where(eq(coupon.id, id));
    }

    await appendOutboxEvent(tx, {
      eventType: 'pricing.coupon_changed',
      aggregateType: 'coupon',
      aggregateId: id,
      payload: { approvalId, action: change.action },
      correlationId,
      idempotencyKey: `price:${approvalId}`,
    });
    await writeAudit(tx, {
      action: 'coupon.changed',
      objectType: 'coupon',
      objectId: id,
      actorId: context.actorId,
      correlationId,
      metadata: { before, after: change },
    });
  }
}
