import { Body, Controller, Get, Inject, Param, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { productCompliance, type Transaction } from '@fanours/db';
import type { Request } from 'express';
import { z } from 'zod';
import { adminWrite } from '../../common/admin-write.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import { reply } from '../../common/http.js';
import { authOf } from '../auth/auth.controller.js';
import { Access } from '../auth/auth.guard.js';
import { throttle } from '../catalog/catalog.controller.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { idOutput, idParam } from '../catalog/contracts.js';
import { assertFreeSheetChange } from '../catalog/sensitive-changes.js';
import { PricingService } from '../pricing/pricing.service.js';
import { ApprovalService } from '../rbac/approval.service.js';
import { RequirePermission } from '../rbac/rbac.guard.js';
import * as contract from './contracts.js';
import { ComplianceService } from './compliance.service.js';

@Access('public')
@Controller('v1/products')
export class ImportEstimateController {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(CatalogService) private readonly catalog: CatalogService,
    @Inject(PricingService) private readonly pricing: PricingService,
    @Inject(ComplianceService) private readonly compliance: ComplianceService,
  ) {}

  @Get(':slug/import-estimate')
  async estimate(@Param('slug') slug: string, @Query() query: unknown, @Req() request: Request) {
    await throttle(this.deps, request);
    const input = contract.estimateQuery.parse(query);
    const { item } = await this.catalog.publishedProduct(
      input.locale,
      z.string().min(1).max(120).parse(slug),
    );
    const quoted = await this.pricing.quote({
      productId: item.id,
      variantId: input.variantId,
      channel: input.channel,
      currency: input.currency,
      quantity: input.quantity,
    });
    if (!quoted.allowed || quoted.totalAmountMinor === null) {
      throw new ApiError('validation_failed');
    }
    const result = await this.compliance.assess({
      countryCode: input.country,
      currency: input.currency,
      salesMode: input.channel,
      lines: [
        {
          productId: item.id,
          variantId: input.variantId,
          goodsMinor: quoted.totalAmountMinor,
          quantity: input.quantity,
        },
      ],
      correlationId: request.correlationId,
    });
    return reply(request, contract.estimateOutput, {
      country: input.country,
      currency: input.currency,
      quantity: input.quantity,
      goodsMinor: quoted.totalAmountMinor,
      status: result.status,
      certainty: result.certainty,
      reasons: [...result.reasons],
      components: result.components.map((c) => ({
        type: c.ruleType,
        certainty: c.certainty,
        // Un montant non validé ne s'affiche que comme fourchette indicative.
        amountMinor: c.certainty === 'validated' ? c.amountMinor : null,
        lowMinor: c.lowMinor,
        highMinor: c.highMinor,
      })),
      totalMinor: result.totalMinor,
      lowMinor: result.lowMinor,
      highMinor: result.highMinor,
      documents: [...result.documents],
      warnings: [...result.warnings],
    });
  }
}

/** Règles et pays : toute écriture passe par une seconde personne. */
@Controller('v1/admin/compliance')
export class ComplianceAdminController {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(ApprovalService) private readonly approvals: ApprovalService,
    @Inject(ComplianceService) private readonly compliance: ComplianceService,
  ) {}

  @RequirePermission('customs_rule', 'read')
  @Get('rules')
  async rules(@Query() query: unknown, @Req() request: Request) {
    const { country } = z.strictObject({ country: contract.country }).parse(query);
    return reply(request, z.unknown(), await this.compliance.rules(country));
  }

  @RequirePermission('customs_rule', 'read')
  @Get('changes')
  async pendingRules(@Req() request: Request) {
    return reply(request, z.unknown(), await this.approvals.pending('trade_rule_change'));
  }

  @RequirePermission('customs_rule', 'create')
  @Post('changes')
  async requestRule(@Body() body: unknown, @Req() request: Request) {
    const change = contract.ruleChange.parse(body);
    const created = await this.approvals.request(
      authOf(request),
      { kind: 'trade_rule_change', payload: change },
      request.correlationId,
    );
    return reply(request, idOutput, created);
  }

  @RequirePermission('customs_rule', 'approve')
  @Post('changes/:id/approve')
  async approveRule(@Param('id') key: string, @Req() request: Request) {
    const { id } = await this.approvals.get('trade_rule_change', idParam.parse(key));
    await this.approvals.approve(authOf(request), id, request.correlationId);
    return reply(request, idOutput, { id });
  }

  @RequirePermission('customs_rule', 'update')
  @Post('changes/:id/execute')
  async executeRule(@Param('id') key: string, @Req() request: Request) {
    const found = await this.approvals.get('trade_rule_change', idParam.parse(key));
    const change = contract.ruleChange.parse(found.payload);
    const actor = authOf(request);
    await this.approvals.execute(
      actor,
      found.id,
      { kind: 'trade_rule_change', payload: found.payload as Record<string, unknown> },
      `trade:${found.id}`,
      request.correlationId,
      (tx) =>
        this.compliance.applyRule(tx, change, {
          approvalId: found.id,
          approverId: found.approvedBy!,
          actorId: actor.userId,
          correlationId: request.correlationId,
        }),
    );
    return reply(request, idOutput, { id: found.id });
  }

  @RequirePermission('country', 'read')
  @Get('countries')
  async countries(@Req() request: Request) {
    return reply(request, z.unknown(), await this.compliance.countries());
  }

  @RequirePermission('country', 'read')
  @Get('country-registry')
  async registry(@Req() request: Request) {
    return reply(request, z.unknown(), await this.compliance.registry());
  }

  @RequirePermission('country', 'read')
  @Get('country-changes')
  async pendingCountries(@Req() request: Request) {
    return reply(request, z.unknown(), await this.approvals.pending('country_suspension'));
  }

  @RequirePermission('country', 'update')
  @Post('country-changes')
  async requestCountry(@Body() body: unknown, @Req() request: Request) {
    const change = contract.countryChange.parse(body);
    const created = await this.approvals.request(
      authOf(request),
      { kind: 'country_suspension', payload: change },
      request.correlationId,
    );
    return reply(request, idOutput, created);
  }

  @RequirePermission('country', 'approve')
  @Post('country-changes/:id/approve')
  async approveCountry(@Param('id') key: string, @Req() request: Request) {
    const { id } = await this.approvals.get('country_suspension', idParam.parse(key));
    await this.approvals.approve(authOf(request), id, request.correlationId);
    return reply(request, idOutput, { id });
  }

  @RequirePermission('country', 'update')
  @Post('country-changes/:id/execute')
  async executeCountry(@Param('id') key: string, @Req() request: Request) {
    const found = await this.approvals.get('country_suspension', idParam.parse(key));
    const change = contract.countryChange.parse(found.payload);
    const actor = authOf(request);
    await this.approvals.execute(
      actor,
      found.id,
      { kind: 'country_suspension', payload: found.payload as Record<string, unknown> },
      `country:${found.id}`,
      request.correlationId,
      (tx) =>
        this.compliance.applyCountry(tx, change, {
          approvalId: found.id,
          approverId: found.approvedBy!,
          actorId: actor.userId,
          correlationId: request.correlationId,
        }),
    );
    return reply(request, idOutput, { id: found.id });
  }

  @RequirePermission('customs_rule', 'read')
  @Get('alerts')
  async alerts(@Req() request: Request) {
    return reply(request, z.unknown(), await this.compliance.alerts());
  }

  @RequirePermission('customs_rule', 'update')
  @Patch('alerts/:id')
  async updateAlert(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const id = idParam.parse(key);
    const { status } = contract.alertUpdate.parse(body);
    const actorId = authOf(request).userId;
    const result = await adminWrite(
      this.deps,
      request,
      { action: 'compliance_alert.updated', objectType: 'compliance_alert', metadata: { status } },
      (tx) => this.compliance.updateAlert(tx, id, status, actorId),
    );
    return reply(request, idOutput, result);
  }

  @RequirePermission('customs_document', 'read')
  @Get('products/:id')
  async productSheets(@Param('id') key: string, @Req() request: Request) {
    const rows = await this.deps.db
      .select()
      .from(productCompliance)
      .where(eq(productCompliance.productId, idParam.parse(key)));
    return reply(request, z.unknown(), rows);
  }

  /** Fiche de conformité du produit entier (hors variante). */
  @RequirePermission('customs_document', 'update')
  @Put('products/:id')
  async saveProductSheet(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const productId = idParam.parse(key);
    const input = contract.productComplianceInput.parse(body);
    const actorId = authOf(request).userId;
    const result = await adminWrite(
      this.deps,
      request,
      {
        action: 'product_compliance.saved',
        objectType: 'product',
        metadata: { input },
      },
      async (tx) => {
        await assertFreeSheetChange(tx, productId, input);
        return writeSheet(tx, productId, input, actorId);
      },
    );
    return reply(request, idOutput, result);
  }
}

/** Toute écriture d'un champ douanier d'un produit en vente, à deux personnes. */
@Controller('v1/admin/product-changes')
export class ProductChangeController {
  constructor(
    @Inject(ApprovalService) private readonly approvals: ApprovalService,
    @Inject(CatalogService) private readonly catalog: CatalogService,
  ) {}

  @RequirePermission('customs_document', 'read')
  @Get()
  async pending(@Req() request: Request) {
    return reply(request, z.unknown(), await this.approvals.pending('product_compliance_change'));
  }

  @RequirePermission('customs_document', 'update')
  @Post()
  async ask(@Body() body: unknown, @Req() request: Request) {
    const change = contract.productChange.parse(body);
    const created = await this.approvals.request(
      authOf(request),
      { kind: 'product_compliance_change', payload: change },
      request.correlationId,
    );
    return reply(request, idOutput, created);
  }

  @RequirePermission('customs_document', 'approve')
  @Post(':id/approve')
  async approve(@Param('id') key: string, @Req() request: Request) {
    const { id } = await this.approvals.get('product_compliance_change', idParam.parse(key));
    await this.approvals.approve(authOf(request), id, request.correlationId);
    return reply(request, idOutput, { id });
  }

  @RequirePermission('customs_document', 'update')
  @Post(':id/execute')
  async execute(@Param('id') key: string, @Req() request: Request) {
    const found = await this.approvals.get('product_compliance_change', idParam.parse(key));
    const change = contract.productChange.parse(found.payload);
    await this.approvals.execute(
      authOf(request),
      found.id,
      { kind: 'product_compliance_change', payload: found.payload as Record<string, unknown> },
      `product:${found.id}`,
      request.correlationId,
      async (tx) => {
        const { productId } = change;
        if (change.target === 'sheet') {
          await writeSheet(tx, productId, change.input, found.approvedBy!);
        } else if (change.target === 'product') {
          await this.catalog.updateProduct(tx, productId, change.input);
        } else {
          await this.catalog.updateVariant(tx, productId, change.variantId, change.input);
        }
      },
    );
    return reply(request, idOutput, { id: found.id });
  }
}

async function writeSheet(
  tx: Transaction,
  productId: string,
  input: z.infer<typeof contract.productComplianceInput>,
  reviewerId: string,
) {
  const values = { ...input, reviewedBy: reviewerId, reviewedAt: new Date() };
  await tx
    .insert(productCompliance)
    .values({ productId, ...values })
    .onConflictDoUpdate({
      target: [productCompliance.productId, productCompliance.variantId],
      set: values,
    });
  return { id: productId };
}
