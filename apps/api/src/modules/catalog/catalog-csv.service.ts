import { Inject, Injectable } from '@nestjs/common';
import { asc, eq, inArray } from 'drizzle-orm';
import {
  category,
  categoryTranslation,
  product,
  productTranslation,
  productVariant,
} from '@fanours/db';
import { parseCsv, toCsv } from '@fanours/domain';
import type { Transaction } from '@fanours/db';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import { CatalogService } from './catalog.service.js';
import * as contract from './contracts.js';

export const MAX_IMPORT_ROWS = 500;

const REQUIRED = [
  'sku',
  'title_fr',
  'moq',
  'order_multiple',
  'origin_country',
  'net_weight_g',
  'gross_weight_g',
  'length_mm',
  'width_mm',
  'height_mm',
] as const;
export const COLUMNS = [
  ...REQUIRED,
  'title_en',
  'title_zh',
  'sales_modes',
  'hs_code',
  'category_slug',
] as const;

const NUMBERS = {
  moq: 'moq',
  order_multiple: 'orderMultiple',
  net_weight_g: 'netWeightG',
  gross_weight_g: 'grossWeightG',
  length_mm: 'lengthMm',
  width_mm: 'widthMm',
  height_mm: 'heightMm',
} as const;

const TITLES = { title_fr: 'fr-FR', title_en: 'en', title_zh: 'zh-CN' } as const;

const slugify = (value: string) =>
  value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .slice(0, 100)
    .replace(/^-+|-+$/g, '');

export interface ImportRow {
  readonly line: number;
  readonly sku: string;
  readonly name: string;
  readonly status: 'new' | 'existing' | 'invalid';
  /** Colonnes en cause. */
  readonly issues: string[];
}

interface Parsed {
  readonly row: ImportRow;
  readonly input?: ReturnType<typeof contract.productCreate.parse>;
  readonly titles: readonly (readonly [string, string])[];
}

/** Import : création seulement. Un SKU déjà connu n'est ni modifié ni remplacé. */
const EXPORT_LIMIT = 5000;

@Injectable()
export class CatalogCsvService {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(CatalogService) private readonly catalog: CatalogService,
  ) {}

  async preview(content: string): Promise<ImportRow[]> {
    return (await this.read(content)).map((parsed) => parsed.row);
  }

  /** Dans la transaction d'administration : tout ou rien. */
  async apply(tx: Transaction, content: string) {
    const rows = await this.read(content);
    let created = 0;
    for (const { row, input, titles } of rows) {
      if (row.status !== 'new' || !input) continue;
      const { id } = await this.catalog.createProduct(tx, input);
      for (const [locale, name] of titles) {
        await tx.insert(productTranslation).values({
          productId: id,
          locale,
          name,
          slug: slugify(`${name}-${input.sku}`),
        });
      }
      await tx.insert(productVariant).values({ productId: id, sku: input.sku });
      created += 1;
    }
    return { created, skipped: rows.length - created };
  }

  private async read(content: string): Promise<Parsed[]> {
    const [header, ...lines] = parseCsv(content);
    const names = header?.map((name) => name.trim().toLowerCase()) ?? [];
    if (REQUIRED.some((name) => !names.includes(name))) throw new ApiError('validation_failed');
    if (lines.length === 0 || lines.length > MAX_IMPORT_ROWS) {
      throw new ApiError('validation_failed');
    }
    const records = lines.map((cells) =>
      Object.fromEntries(names.map((name, i) => [name, (cells[i] ?? '').trim()])),
    ) as Partial<Record<(typeof COLUMNS)[number], string>>[];

    const { db } = this.deps;
    const skus = records.map((r) => r.sku ?? '').filter(Boolean);
    const [products, variants, categories] = await Promise.all([
      db.select({ sku: product.sku }).from(product).where(inArray(product.sku, skus)),
      db
        .select({ sku: productVariant.sku })
        .from(productVariant)
        .where(inArray(productVariant.sku, skus)),
      db
        .select({ id: category.id, slug: categoryTranslation.slug })
        .from(categoryTranslation)
        .innerJoin(category, eq(category.id, categoryTranslation.categoryId))
        .where(eq(categoryTranslation.locale, 'fr-FR')),
    ]);
    const known = new Set([...products, ...variants].map((r) => r.sku));
    const byslug = new Map(categories.map((c) => [c.slug, c.id]));
    const seen = new Set<string>();

    return records.map((record, index) => {
      const sku = record.sku ?? '';
      const issues: string[] = [];
      const categoryId = record.category_slug ? byslug.get(record.category_slug) : null;
      if (categoryId === undefined) issues.push('category_slug');
      const checked = contract.productCreate.safeParse({
        sku,
        salesModes: record.sales_modes?.split('|') ?? ['wholesale'],
        originCountry: record.origin_country,
        ...Object.fromEntries(
          Object.entries(NUMBERS).map(([column, field]) => [
            field,
            Number(record[column as keyof typeof NUMBERS] || Number.NaN),
          ]),
        ),
        ...(record.hs_code ? { hsCode: record.hs_code } : {}),
        ...(record.sales_modes === '' ? { salesModes: ['wholesale'] } : {}),
        categoryId: categoryId ?? null,
      });
      if (!checked.success) {
        for (const issue of checked.error.issues) {
          const field = String(issue.path[0]);
          const column = Object.entries(NUMBERS).find(([, f]) => f === field)?.[0];
          issues.push(
            column ??
              { originCountry: 'origin_country', salesModes: 'sales_modes', hsCode: 'hs_code' }[
                field
              ] ??
              field,
          );
        }
      } else if (checked.data.grossWeightG < checked.data.netWeightG) {
        issues.push('gross_weight_g');
      }
      const titles = Object.entries(TITLES).flatMap(([column, locale]) => {
        const name = record[column as keyof typeof TITLES] ?? '';
        if (name.length > 160 || (column === 'title_fr' && name === '')) issues.push(column);
        return name === '' ? [] : [[locale, name] as const];
      });
      if (seen.has(sku)) issues.push('sku');
      seen.add(sku);
      const status = known.has(sku) ? 'existing' : issues.length > 0 ? 'invalid' : ('new' as const);
      return {
        row: {
          line: index + 2,
          sku,
          name: record.title_fr ?? '',
          status,
          issues: status === 'existing' ? [] : [...new Set(issues)],
        },
        ...(checked.success ? { input: checked.data } : {}),
        titles,
      };
    });
  }

  async export(): Promise<{ csv: string; truncated: boolean }> {
    const { db } = this.deps;
    const [products, translations, categories] = await Promise.all([
      // Une ligne de plus que la limite prouve que le fichier est incomplet.
      db
        .select()
        .from(product)
        .orderBy(asc(product.sku))
        .limit(EXPORT_LIMIT + 1),
      db.select().from(productTranslation),
      db.select().from(categoryTranslation).where(eq(categoryTranslation.locale, 'fr-FR')),
    ]);
    const titles = new Map(translations.map((t) => [`${t.productId}:${t.locale}`, t.name]));
    const slugs = new Map(categories.map((c) => [c.categoryId, c.slug]));
    const truncated = products.length > EXPORT_LIMIT;
    if (truncated) products.pop();
    const csv = toCsv([
      [...COLUMNS, 'status'],
      ...products.map((p) => [
        p.sku,
        titles.get(`${p.id}:fr-FR`),
        p.moq,
        p.orderMultiple,
        p.originCountry,
        p.netWeightG,
        p.grossWeightG,
        p.lengthMm,
        p.widthMm,
        p.heightMm,
        titles.get(`${p.id}:en`),
        titles.get(`${p.id}:zh-CN`),
        p.salesModes.join('|'),
        p.hsCode,
        p.categoryId ? slugs.get(p.categoryId) : '',
        p.status,
      ]),
    ]);
    return { csv, truncated };
  }
}
