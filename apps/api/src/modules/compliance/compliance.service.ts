import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import {
  appendOutboxEvent,
  category,
  complianceAlert,
  countryRegistry,
  product,
  productCompliance,
  raiseComplianceAlerts,
  tradeCountry,
  tradeRule,
  tradeRuleVersion,
  type Transaction,
} from '@fanours/db';
import {
  assessImport,
  type Assessment,
  type AssessLine,
  type RuleType,
  type TradeRule,
  type TradeRuleVersion,
} from '@fanours/compliance';
import { fromMinorUnits, numericToMinor, type CurrencyCode } from '@fanours/pricing';
import { writeAudit } from '../../common/audit.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import type { CountryChange, RuleChange, VersionInput } from './contracts.js';

export interface AssessRequest {
  readonly countryCode: string;
  readonly currency: CurrencyCode;
  /** Montants calculés par le serveur, jamais reçus du navigateur. */
  readonly lines: readonly {
    readonly productId: string;
    readonly variantId: string;
    readonly goodsMinor: number;
    readonly quantity: number;
  }[];
  readonly shippingMinor?: number | null;
  readonly insuranceMinor?: number | null;
  /** Incoterm du tarif de transport proposé. */
  readonly incoterm?: string | null;
  readonly salesMode?: string | null;
  /** Date de la commande : les règles se jugent à cette date. */
  readonly date?: Date;
  readonly correlationId: string;
}

export interface ChangeContext {
  readonly approvalId: string;
  /** La seconde personne : c'est elle qui valide la règle. */
  readonly approverId: string;
  readonly actorId: string;
  readonly correlationId: string;
}

type VersionRow = typeof tradeRuleVersion.$inferSelect;

function toVersion(row: VersionRow): TradeRuleVersion {
  const minor = (value: string | null) =>
    value === null || row.currency === null ? null : numericToMinor(value, row.currency);
  return {
    ...row,
    calculationMode: row.calculationMode as TradeRuleVersion['calculationMode'],
    taxableBase: row.taxableBase as TradeRuleVersion['taxableBase'],
    certainty: row.certainty as TradeRuleVersion['certainty'],
    amountMinor: minor(row.amount),
    thresholdMinor: minor(row.thresholdAmount),
  };
}

@Injectable()
export class ComplianceService {
  constructor(@Inject(DEPS) private readonly deps: AppDeps) {}

  /** Seule source des frais d'import : fiche, panier et commande passent par ici. */
  async assess(request: AssessRequest): Promise<Assessment> {
    const { countryCode } = request;
    const [country] = await this.deps.db
      .select()
      .from(tradeCountry)
      .where(eq(tradeCountry.code, countryCode));
    const result = assessImport({
      date: request.date ?? new Date(),
      currency: request.currency,
      country: country
        ? {
            salesStatus: country.salesStatus as 'open' | 'quote_only' | 'blocked',
            requiredRuleTypes: country.requiredRuleTypes as RuleType[],
            incoterms: country.incoterms,
            currencies: country.currencies,
            requiredDocuments: country.requiredDocuments,
            taxIdRequired: country.taxIdRequired,
          }
        : null,
      lines: await this.lines(request, country?.restrictedCategories ?? []),
      incoterm: request.incoterm ?? null,
      salesMode: request.salesMode ?? null,
      shippingMinor: request.shippingMinor ?? null,
      insuranceMinor: request.insuranceMinor ?? null,
      rules: await this.rules(countryCode),
    });
    await raiseComplianceAlerts(this.deps.db, result.alerts, request.correlationId);
    return result;
  }

  async rules(countryCode: string): Promise<(TradeRule & { countryCode: string })[]> {
    const rules = await this.deps.db
      .select()
      .from(tradeRule)
      .where(eq(tradeRule.countryCode, countryCode))
      .orderBy(asc(tradeRule.key));
    if (rules.length === 0) return [];
    const versions = await this.deps.db
      .select()
      .from(tradeRuleVersion)
      .where(
        inArray(
          tradeRuleVersion.tradeRuleId,
          rules.map((rule) => rule.id),
        ),
      )
      .orderBy(asc(tradeRuleVersion.versionNo));
    return rules.map((rule) => ({
      ...rule,
      scope: rule.scope as TradeRule['scope'],
      ruleType: rule.ruleType as RuleType,
      versions: versions.filter((v) => v.tradeRuleId === rule.id).map(toVersion),
    }));
  }

  private async lines(
    { lines, countryCode }: AssessRequest,
    restrictedCategories: readonly string[],
  ): Promise<AssessLine[]> {
    const ids = lines.map((line) => line.productId);
    const products = await this.deps.db
      .select({ id: product.id, categoryId: product.categoryId, parentId: category.parentId })
      .from(product)
      .leftJoin(category, eq(category.id, product.categoryId))
      .where(inArray(product.id, ids));
    const sheets = await this.deps.db
      .select()
      .from(productCompliance)
      .where(inArray(productCompliance.productId, ids));

    return lines.map((line) => {
      const found = products.find((row) => row.id === line.productId);
      if (!found) throw new ApiError('not_found');
      const own = sheets.filter((sheet) => sheet.productId === line.productId);
      // La fiche de la variante complète celle du produit ; les restrictions se cumulent.
      const variant = own.find((sheet) => sheet.variantId === line.variantId);
      const general = own.find((sheet) => sheet.variantId === null);
      const categoryIds = [found.categoryId, found.parentId].filter((id) => id !== null);
      return {
        productId: line.productId,
        categoryIds,
        hsCode: variant?.hsCodeValidated ?? general?.hsCodeValidated ?? null,
        restricted:
          categoryIds.some((id) => restrictedCategories.includes(id)) ||
          [variant, general].some((sheet) => sheet?.restrictedCountries.includes(countryCode)),
        goodsMinor: line.goodsMinor,
        quantity: line.quantity,
      };
    });
  }

  countries() {
    return this.deps.db.select().from(tradeCountry).orderBy(asc(tradeCountry.code));
  }

  /** Les pays des marchés, avec ou sans profil : sans profil, la vente est sur devis. */
  registry() {
    return this.deps.db
      .select({
        code: countryRegistry.code,
        region: countryRegistry.region,
        salesStatus: sql<string>`coalesce(${tradeCountry.salesStatus}, 'quote_only')`,
      })
      .from(countryRegistry)
      .leftJoin(tradeCountry, eq(tradeCountry.code, countryRegistry.code))
      .orderBy(asc(countryRegistry.code));
  }

  alerts() {
    return this.deps.db
      .select({
        id: complianceAlert.id,
        ruleId: complianceAlert.ruleId,
        ruleKey: tradeRule.key,
        countryCode: tradeRule.countryCode,
        kind: complianceAlert.kind,
        severity: complianceAlert.severity,
        status: complianceAlert.status,
        createdAt: complianceAlert.createdAt,
      })
      .from(complianceAlert)
      .innerJoin(tradeRule, eq(tradeRule.id, complianceAlert.ruleId))
      .where(inArray(complianceAlert.status, ['open', 'in_progress']))
      .orderBy(desc(complianceAlert.createdAt))
      .limit(200);
  }

  async updateAlert(
    tx: Transaction,
    id: string,
    status: 'in_progress' | 'resolved' | 'dismissed',
    actorId: string,
  ) {
    const closed = status !== 'in_progress';
    const [updated] = await tx
      .update(complianceAlert)
      .set({
        status,
        resolvedAt: closed ? sql`now()` : null,
        resolvedBy: closed ? actorId : null,
      })
      .where(
        and(eq(complianceAlert.id, id), inArray(complianceAlert.status, ['open', 'in_progress'])),
      )
      .returning({ id: complianceAlert.id });
    if (!updated) throw new ApiError('not_found');
    return updated;
  }

  /** Effet d'une demande approuvée, dans la transaction qui consomme l'approbation. */
  async applyRule(tx: Transaction, change: RuleChange, context: ChangeContext): Promise<void> {
    const { approvalId, correlationId } = context;
    let ruleId: string;
    let before: unknown;

    if (change.action === 'create_rule') {
      // La version est écrite à part ; l'action n'est pas une colonne.
      const rule = { ...change, action: undefined, version: undefined };
      const [created] = await tx
        .insert(tradeRule)
        .values({ ...rule, approvalId })
        .returning({ id: tradeRule.id });
      ruleId = created!.id;
      await this.addVersion(tx, ruleId, 1, change.version, context);
    } else {
      ruleId = change.ruleId;
      const [rule] = await tx.select().from(tradeRule).where(eq(tradeRule.id, ruleId));
      if (!rule?.isActive) throw new ApiError('not_found');
      if (change.action === 'retire_rule') {
        before = rule;
        await tx
          .update(tradeRule)
          .set({ isActive: false, closedApprovalId: approvalId })
          .where(eq(tradeRule.id, ruleId));
      } else {
        const versions = await tx
          .select()
          .from(tradeRuleVersion)
          .where(eq(tradeRuleVersion.tradeRuleId, ruleId))
          .orderBy(desc(tradeRuleVersion.versionNo));
        const last = versions[0];
        if (last?.versionNo !== change.expectedVersion) throw new ApiError('conflict');
        before = last;
        const from = new Date(change.version.validFrom);
        for (const open of versions.filter((v) => v.validTo === null || v.validTo > from)) {
          await tx
            .update(tradeRuleVersion)
            .set({
              validTo: from > open.validFrom ? from : open.validFrom,
              closedApprovalId: approvalId,
            })
            .where(eq(tradeRuleVersion.id, open.id));
        }
        await this.addVersion(tx, ruleId, last.versionNo + 1, change.version, context);
      }
    }

    await appendOutboxEvent(tx, {
      eventType: 'compliance.rule_changed',
      aggregateType: 'trade_rule',
      aggregateId: ruleId,
      payload: { approvalId, action: change.action },
      correlationId,
      idempotencyKey: `trade:${approvalId}`,
    });
    await writeAudit(tx, {
      action: 'customs_rule.changed',
      objectType: 'trade_rule',
      objectId: ruleId,
      actorId: context.actorId,
      correlationId,
      metadata: { approverId: context.approverId, before, after: change },
    });
  }

  private async addVersion(
    tx: Transaction,
    tradeRuleId: string,
    versionNo: number,
    input: VersionInput,
    { approvalId, approverId }: ChangeContext,
  ) {
    const { amountMinor, thresholdMinor, currency, validFrom, validTo, reviewDueAt } = input;
    const decimal = (value: number | null) =>
      value === null || currency === null ? null : fromMinorUnits(value, currency);
    // Sans devise, un montant serait ignoré en silence : refusé.
    if (currency === null && (amountMinor !== null || thresholdMinor !== null)) {
      throw new ApiError('validation_failed');
    }
    const validated = input.certainty === 'validated';
    await tx.insert(tradeRuleVersion).values({
      // Les champs qui ne sont pas des colonnes sont ignorés par Drizzle.
      ...input,
      tradeRuleId,
      versionNo,
      approvalId,
      amount: decimal(amountMinor),
      thresholdAmount: decimal(thresholdMinor),
      validFrom: new Date(validFrom),
      validTo: validTo === null ? null : new Date(validTo),
      reviewDueAt: reviewDueAt === null ? null : new Date(reviewDueAt),
      validatedBy: validated ? approverId : null,
      validatedAt: validated ? new Date() : null,
    });
  }

  async applyCountry(tx: Transaction, change: CountryChange, context: ChangeContext) {
    const { code, expectedRevision, reason, ...profile } = change;
    const [before] = await tx.select().from(tradeCountry).where(eq(tradeCountry.code, code));
    if ((before?.revision ?? 0) !== expectedRevision) throw new ApiError('conflict');
    // Un champ absent de la demande garde sa valeur.
    const values = { ...profile, statusReason: reason, approvalId: context.approvalId };
    if (before) {
      await tx
        .update(tradeCountry)
        .set({ ...values, revision: expectedRevision + 1, updatedAt: new Date() })
        .where(eq(tradeCountry.code, code));
    } else {
      await tx.insert(tradeCountry).values({ code, ...values });
    }
    await writeAudit(tx, {
      action: 'country.changed',
      objectType: 'country',
      objectId: code,
      actorId: context.actorId,
      correlationId: context.correlationId,
      metadata: { approverId: context.approverId, before, after: change },
    });
  }
}
