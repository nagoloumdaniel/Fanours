import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, ilike, isNull, or, sql } from 'drizzle-orm';
import {
  appendOutboxEvent,
  category,
  categoryTranslation,
  homeSlide,
  homeSlideTranslation,
  priceTier,
  product,
  productMedia,
  productTranslation,
  productVariant,
  type Transaction,
} from '@fanours/db';
import type { z } from 'zod';
import { numericToMinor } from '@fanours/pricing';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import { LOCALES, type CatalogLocale } from './contracts.js';
import type * as contract from './contracts.js';

type ProductStatus = (typeof contract.PRODUCT_STATUSES)[number];

const TRANSITIONS: Record<ProductStatus, readonly ProductStatus[]> = {
  draft: ['in_review', 'published', 'archived'],
  in_review: ['draft', 'published', 'archived'],
  published: ['suspended', 'archived'],
  suspended: ['draft', 'published', 'archived'],
  archived: ['draft'],
};

/** Retire les clés absentes : un PATCH n'écrase que ce qui est envoyé. */
export function defined<T extends object>(value: T) {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>;
  };
}

function found<T>(row: T | undefined): T {
  if (row === undefined) throw new ApiError('not_found');
  return row;
}

@Injectable()
export class CatalogService {
  constructor(@Inject(DEPS) private readonly deps: AppDeps) {}

  async categories(lang: CatalogLocale) {
    const { rows } = await this.deps.db.execute<{
      id: string;
      parentId: string | null;
      name: string;
      slug: string;
      description: string;
      imageKey: string | null;
    }>(sql`
      SELECT c.id, c.parent_id AS "parentId", c.image_key AS "imageKey",
             t.name, t.slug, t.description
        FROM category c
        LEFT JOIN category p ON p.id = c.parent_id
        JOIN LATERAL (
          SELECT name, slug, description FROM category_translation
           WHERE category_id = c.id AND locale IN (${lang}, 'fr-FR')
           ORDER BY (locale = ${lang}) DESC LIMIT 1
        ) t ON true
       WHERE c.is_active AND coalesce(p.is_active, true)
       ORDER BY c.position, t.name`);
    return rows;
  }

  async categoryBySlug(lang: CatalogLocale, slug: string) {
    const [match] = await this.deps.db
      .select({ id: categoryTranslation.categoryId })
      .from(categoryTranslation)
      .where(and(eq(categoryTranslation.locale, lang), eq(categoryTranslation.slug, slug)));
    const all = await this.categories(lang);
    const current = found(all.find((item) => item.id === match?.id));
    return { ...current, children: all.filter((item) => item.parentId === current.id) };
  }

  async slides(lang: CatalogLocale) {
    const { rows } = await this.deps.db.execute<{
      id: string;
      title: string;
      ctaLabel: string;
      linkPath: string;
      imageKey: string;
    }>(sql`
      SELECT s.id, s.link_path AS "linkPath", s.image_key AS "imageKey",
             t.title, t.cta_label AS "ctaLabel"
        FROM home_slide s
        JOIN LATERAL (
          SELECT title, cta_label FROM home_slide_translation
           WHERE slide_id = s.id AND locale IN (${lang}, 'fr-FR')
           ORDER BY (locale = ${lang}) DESC LIMIT 1
        ) t ON true
       WHERE s.is_active
         AND (s.starts_at IS NULL OR s.starts_at <= now())
         AND (s.ends_at IS NULL OR s.ends_at > now())
       ORDER BY s.position, s.created_at
       LIMIT 10`);
    return rows;
  }

  /** Produit publié seulement : tout autre statut répond comme un produit absent. */
  async publishedProduct(lang: CatalogLocale, slug: string) {
    const db = this.deps.db;
    const [match] = await db
      .select({ product, translation: productTranslation })
      .from(productTranslation)
      .innerJoin(product, eq(product.id, productTranslation.productId))
      .where(
        and(
          eq(productTranslation.locale, lang),
          eq(productTranslation.slug, slug),
          eq(product.status, 'published'),
        ),
      );
    const { product: item, translation } = found(match);
    const [variants, media, slugs, related] = await Promise.all([
      db.execute<{
        id: string;
        sku: string;
        attributes: Record<string, string>;
        moq: number | null;
        orderMultiple: number | null;
        inStock: boolean;
      }>(sql`
        SELECT v.id, v.sku, v.attributes, v.moq, v.order_multiple AS "orderMultiple",
               coalesce(sum(i.on_hand - i.reserved - i.damaged - i.in_quality_control
                            - i.safety_stock) > 0, false) AS "inStock"
          FROM product_variant v
          LEFT JOIN inventory_item i ON i.variant_id = v.id
         WHERE v.product_id = ${item.id} AND v.is_active
         GROUP BY v.id ORDER BY v.sku`),
      db
        .select()
        .from(productMedia)
        .where(eq(productMedia.productId, item.id))
        .orderBy(asc(productMedia.position), asc(productMedia.id)),
      db
        .select({ locale: productTranslation.locale, slug: productTranslation.slug })
        .from(productTranslation)
        .where(eq(productTranslation.productId, item.id)),
      db.execute<{ slug: string; name: string }>(sql`
        SELECT t.slug, t.name
          FROM product p
          JOIN product_translation t ON t.product_id = p.id AND t.locale = ${lang}
         WHERE p.category_id = ${item.categoryId} AND p.id <> ${item.id}
           AND p.status = 'published'
         ORDER BY p.position, p.created_at DESC LIMIT 8`),
    ]);
    return { item, translation, variants: variants.rows, media, slugs, related: related.rows };
  }

  async adminProducts(filter: z.infer<typeof contract.adminListQuery>) {
    const { status, after, limit, categoryId } = filter;
    // « % » et « _ » saisis sont cherchés tels quels.
    const q = filter.q?.replace(/[\\%_]/g, '\\$&');
    const name = sql<string | null>`(SELECT name FROM product_translation t
      WHERE t.product_id = ${product}.id AND t.locale = 'fr-FR')`;
    return this.deps.db
      .select({ id: product.id, sku: product.sku, status: product.status, name })
      .from(product)
      .where(
        and(
          status === undefined ? undefined : eq(product.status, status),
          categoryId === undefined ? undefined : eq(product.categoryId, categoryId),
          q === undefined
            ? undefined
            : or(ilike(product.sku, `${q}%`), sql`${name} ILIKE ${`%${q}%`}`),
          after === undefined ? undefined : gt(product.sku, after),
        ),
      )
      .orderBy(asc(product.sku))
      .limit(limit);
  }

  async adminProduct(id: string) {
    const db = this.deps.db;
    const item = found((await db.select().from(product).where(eq(product.id, id)))[0]);
    const [translations, variants, media, tiers] = await Promise.all([
      db.select().from(productTranslation).where(eq(productTranslation.productId, id)),
      db.select().from(productVariant).where(eq(productVariant.productId, id)),
      db
        .select()
        .from(productMedia)
        .where(eq(productMedia.productId, id))
        .orderBy(asc(productMedia.position)),
      db
        .select()
        .from(priceTier)
        .where(
          and(
            eq(priceTier.productId, id),
            or(isNull(priceTier.validTo), gt(priceTier.validTo, sql`now()`)),
          ),
        )
        .orderBy(asc(priceTier.channel), asc(priceTier.currency), asc(priceTier.minQty)),
    ]);
    return {
      ...item,
      createdAt: item.createdAt.toISOString(),
      updatedAt: item.updatedAt.toISOString(),
      // La colonne de recherche n'a pas d'usage à l'écran.
      translations: translations.map((row) => ({ ...row, searchVector: undefined })),
      variants,
      media,
      transitions: TRANSITIONS[item.status as ProductStatus],
      tiers: tiers.map((tier) => ({
        variantId: tier.variantId,
        channel: tier.channel,
        currency: tier.currency,
        minQty: tier.minQty,
        maxQty: tier.maxQty,
        unitAmountMinor: numericToMinor(tier.unitPrice, tier.currency),
      })),
    };
  }

  async adminCategories() {
    const [rows, translations] = await Promise.all([
      this.deps.db.select().from(category).orderBy(asc(category.position)),
      this.deps.db.select().from(categoryTranslation),
    ]);
    return rows.map((row) => ({
      id: row.id,
      parentId: row.parentId,
      position: row.position,
      imageKey: row.imageKey,
      isActive: row.isActive,
      translations: translations.filter((t) => t.categoryId === row.id),
    }));
  }

  /** Deux niveaux au plus (rayon, sous-rayon) : aucun cycle possible. */
  private async assertParent(tx: Transaction, id: string | null, parentId: string) {
    const [parent] = await tx.select().from(category).where(eq(category.id, parentId));
    if (!parent || parent.parentId !== null || parentId === id) throw new ApiError('conflict');
    if (id === null) return;
    const [child] = await tx.select().from(category).where(eq(category.parentId, id)).limit(1);
    if (child) throw new ApiError('conflict');
  }

  async saveCategory(
    tx: Transaction,
    id: string | null,
    input: z.infer<typeof contract.categoryUpdate>,
  ) {
    const { translations, ...fields } = input;
    if (fields.parentId) await this.assertParent(tx, id, fields.parentId);
    const [row] =
      id === null
        ? await tx.insert(category).values(defined(fields)).returning({ id: category.id })
        : await tx
            .update(category)
            .set({ ...defined(fields), updatedAt: new Date() })
            .where(eq(category.id, id))
            .returning({ id: category.id });
    const saved = found(row);
    for (const [lang, value] of Object.entries(translations ?? {})) {
      await tx
        .insert(categoryTranslation)
        .values({ categoryId: saved.id, locale: lang, ...value })
        .onConflictDoUpdate({
          target: [categoryTranslation.categoryId, categoryTranslation.locale],
          set: value,
        });
    }
    return saved;
  }

  /** La base refuse (conflit) une catégorie qui a des produits ou des sous-catégories. */
  async deleteCategory(tx: Transaction, id: string) {
    const [row] = await tx
      .delete(category)
      .where(eq(category.id, id))
      .returning({ id: category.id });
    return found(row);
  }

  async createProduct(tx: Transaction, input: z.infer<typeof contract.productCreate>) {
    const { sku, salesModes, moq, orderMultiple, originCountry, ...rest } = input;
    const { netWeightG, grossWeightG, lengthMm, widthMm, heightMm, ...optional } = rest;
    const [row] = await tx
      .insert(product)
      .values({
        ...defined(optional),
        sku,
        salesModes,
        moq,
        orderMultiple,
        originCountry,
        netWeightG,
        grossWeightG,
        lengthMm,
        widthMm,
        heightMm,
      })
      .returning({ id: product.id });
    return found(row);
  }

  async updateProduct(tx: Transaction, id: string, input: z.infer<typeof contract.productUpdate>) {
    const [row] = await tx
      .update(product)
      .set({ ...defined(input), updatedAt: new Date() })
      .where(eq(product.id, id))
      .returning({ id: product.id, status: product.status });
    const updated = found(row);
    if (updated.status === 'published') await this.assertPublishable(tx, id);
    return { id };
  }

  /** Ce qu'une fiche publiée doit toujours avoir. */
  async assertPublishable(tx: Transaction, id: string): Promise<void> {
    const [item] = await tx.select().from(product).where(eq(product.id, id));
    const { salesModes, moq } = found(item);
    const translations = await tx
      .select({ locale: productTranslation.locale })
      .from(productTranslation)
      .where(eq(productTranslation.productId, id));
    const variants = await tx
      .select({ id: productVariant.id })
      .from(productVariant)
      .where(and(eq(productVariant.productId, id), eq(productVariant.isActive, true)));
    const tiers = await tx
      .select({ channel: priceTier.channel, minQty: priceTier.minQty })
      .from(priceTier)
      .where(
        and(
          eq(priceTier.productId, id),
          // Prix commun à toutes les variantes : aucune n'est sans prix.
          isNull(priceTier.variantId),
          or(isNull(priceTier.validTo), gt(priceTier.validTo, sql`now()`)),
        ),
      );
    const priced = salesModes.every((mode) =>
      tiers.some((t) => t.channel === mode && t.minQty <= (mode === 'wholesale' ? moq : 1)),
    );
    if (translations.length < LOCALES.length || variants.length === 0 || !priced) {
      throw new ApiError('conflict');
    }
  }

  async setStatus(tx: Transaction, id: string, status: ProductStatus, correlationId: string) {
    const [current] = await tx.select().from(product).where(eq(product.id, id)).for('update');
    const from = found(current).status as ProductStatus;
    if (!TRANSITIONS[from].includes(status)) throw new ApiError('conflict');
    if (status === 'published') await this.assertPublishable(tx, id);
    await tx.update(product).set({ status, updatedAt: new Date() }).where(eq(product.id, id));
    await appendOutboxEvent(tx, {
      eventType: 'catalog.product_status_changed',
      aggregateType: 'product',
      aggregateId: id,
      payload: { from, to: status },
      correlationId,
      idempotencyKey: `catalog.status:${id}:${correlationId}`,
    });
    return { id };
  }

  async saveTranslation(
    tx: Transaction,
    productId: string,
    lang: CatalogLocale,
    input: z.infer<typeof contract.productTranslationInput>,
  ) {
    await tx
      .insert(productTranslation)
      .values({ productId, locale: lang, ...input })
      .onConflictDoUpdate({
        target: [productTranslation.productId, productTranslation.locale],
        set: input,
      });
    return { id: productId };
  }

  async createVariant(
    tx: Transaction,
    productId: string,
    input: z.infer<typeof contract.variantCreate>,
  ) {
    const { sku, ...rest } = input;
    const [row] = await tx
      .insert(productVariant)
      .values({ ...defined(rest), sku, productId })
      .returning({ id: productVariant.id });
    return found(row);
  }

  async updateVariant(
    tx: Transaction,
    productId: string,
    variantId: string,
    input: z.infer<typeof contract.variantUpdate>,
  ) {
    const [row] = await tx
      .update(productVariant)
      .set(defined(input))
      .where(and(eq(productVariant.id, variantId), eq(productVariant.productId, productId)))
      .returning({ id: productVariant.id });
    const updated = found(row);
    const [item] = await tx.select().from(product).where(eq(product.id, productId));
    if (item?.status === 'published') await this.assertPublishable(tx, productId);
    return updated;
  }

  async addMedia(tx: Transaction, productId: string, input: z.infer<typeof contract.mediaCreate>) {
    const [row] = await tx
      .insert(productMedia)
      .values({ ...input, productId })
      .returning({ id: productMedia.id });
    return found(row);
  }

  async removeMedia(tx: Transaction, productId: string, mediaId: string) {
    const [row] = await tx
      .delete(productMedia)
      .where(and(eq(productMedia.id, mediaId), eq(productMedia.productId, productId)))
      .returning({ id: productMedia.id });
    return found(row);
  }

  async adminSlides() {
    const [slides, translations] = await Promise.all([
      this.deps.db.select().from(homeSlide).orderBy(asc(homeSlide.position)),
      this.deps.db.select().from(homeSlideTranslation),
    ]);
    return slides.map((slide) => ({
      ...slide,
      startsAt: slide.startsAt?.toISOString() ?? null,
      endsAt: slide.endsAt?.toISOString() ?? null,
      createdAt: slide.createdAt.toISOString(),
      updatedAt: slide.updatedAt.toISOString(),
      translations: translations.filter((t) => t.slideId === slide.id),
    }));
  }

  async saveSlide(tx: Transaction, id: string | null, input: z.infer<typeof contract.slideUpdate>) {
    const { translations, startsAt, endsAt, imageKey, linkPath, ...rest } = input;
    const date = (value: string | null | undefined) =>
      value === undefined ? undefined : value === null ? null : new Date(value);
    const fields = defined({
      ...rest,
      imageKey,
      linkPath,
      startsAt: date(startsAt),
      endsAt: date(endsAt),
    });
    const [row] =
      id === null
        ? await tx
            .insert(homeSlide)
            .values({ ...fields, imageKey: found(imageKey), linkPath: found(linkPath) })
            .returning({ id: homeSlide.id })
        : await tx
            .update(homeSlide)
            .set({ ...fields, updatedAt: new Date() })
            .where(eq(homeSlide.id, id))
            .returning({ id: homeSlide.id });
    const saved = found(row);
    for (const [lang, value] of Object.entries(translations ?? {})) {
      await tx
        .insert(homeSlideTranslation)
        .values({ slideId: saved.id, locale: lang, ...value })
        .onConflictDoUpdate({
          target: [homeSlideTranslation.slideId, homeSlideTranslation.locale],
          set: value,
        });
    }
    return saved;
  }

  async deleteSlide(tx: Transaction, id: string) {
    const [row] = await tx
      .delete(homeSlide)
      .where(eq(homeSlide.id, id))
      .returning({ id: homeSlide.id });
    return found(row);
  }
}
