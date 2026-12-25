import { Body, Controller, Get, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { adminActionApproval } from '@fanours/db';
import type { CurrencyCode } from '@fanours/pricing';
import type { Request } from 'express';
import { z } from 'zod';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import { reply } from '../../common/http.js';
import { authOf } from '../auth/auth.controller.js';
import { Access } from '../auth/auth.guard.js';
import { throttle } from '../catalog/catalog.controller.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { idOutput, idParam } from '../catalog/contracts.js';
import { ApprovalService } from '../rbac/approval.service.js';
import { RequirePermission } from '../rbac/rbac.guard.js';
import * as contract from './contracts.js';
import { PricingService } from './pricing.service.js';

const tiersQuery = z.strictObject({
  locale: z.enum(['fr-FR', 'en', 'zh-CN']).default('fr-FR'),
  currency: contract.currency.default('EUR'),
});
const slugParam = z.string().min(1).max(120);

@Access('public')
@Controller('v1/products')
export class PricingController {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(CatalogService) private readonly catalog: CatalogService,
    @Inject(PricingService) private readonly pricing: PricingService,
  ) {}

  @Get(':slug/tiers')
  async tiers(@Param('slug') slug: string, @Query() query: unknown, @Req() request: Request) {
    await throttle(this.deps, request);
    const { locale, currency } = tiersQuery.parse(query);
    const { item } = await this.catalog.publishedProduct(locale, slugParam.parse(slug));
    return reply(request, contract.publicTiersOutput, {
      currency,
      tiers: await this.pricing.tiers(item.id, currency as CurrencyCode),
    });
  }

  /** Prix public d'une quantité, calculé par le serveur. Les prix négociés passent par le panier. */
  @Get(':slug/price')
  async price(@Param('slug') slug: string, @Query() query: unknown, @Req() request: Request) {
    await throttle(this.deps, request);
    const input = contract.quoteQuery.parse(query);
    const { item } = await this.catalog.publishedProduct(input.locale, slugParam.parse(slug));
    return reply(
      request,
      contract.quoteOutput,
      await this.pricing.quote({
        productId: item.id,
        variantId: input.variantId,
        channel: input.channel,
        currency: input.currency as CurrencyCode,
        quantity: input.quantity,
      }),
    );
  }
}

/** Tout changement de prix passe par une seconde personne (cahier §19, double contrôle). */
@Controller('v1/admin/price-changes')
export class PriceChangeController {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(ApprovalService) private readonly approvals: ApprovalService,
    @Inject(PricingService) private readonly pricing: PricingService,
  ) {}

  private async find(key: string) {
    const [row] = await this.deps.db
      .select()
      .from(adminActionApproval)
      .where(
        and(
          eq(adminActionApproval.id, idParam.parse(key)),
          eq(adminActionApproval.kind, 'price_tier_change'),
        ),
      );
    if (!row) throw new ApiError('not_found');
    return row;
  }

  @RequirePermission('price_tier', 'read')
  @Get()
  async pending(@Req() request: Request) {
    const rows = await this.deps.db
      .select()
      .from(adminActionApproval)
      .where(
        and(
          eq(adminActionApproval.kind, 'price_tier_change'),
          inArray(adminActionApproval.approvalStatus, ['pending', 'approved']),
          sql`${adminActionApproval.expiresAt} > now()`,
        ),
      )
      .orderBy(desc(adminActionApproval.createdAt))
      .limit(100);
    return reply(
      request,
      z.unknown(),
      rows.map((row) => ({
        id: row.id,
        status: row.approvalStatus,
        requestedBy: row.requestedBy,
        change: row.payload,
      })),
    );
  }

  @RequirePermission('price_tier', 'create')
  @Post()
  async request(@Body() body: unknown, @Req() request: Request) {
    const change = contract.priceChange.parse(body);
    const created = await this.approvals.request(
      authOf(request),
      { kind: 'price_tier_change', payload: change },
      request.correlationId,
    );
    return reply(request, idOutput, created);
  }

  @RequirePermission('price_tier', 'approve')
  @Post(':id/approve')
  async approve(@Param('id') key: string, @Req() request: Request) {
    const { id } = await this.find(key);
    await this.approvals.approve(authOf(request), id, request.correlationId);
    return reply(request, idOutput, { id });
  }

  @RequirePermission('price_tier', 'update')
  @Post(':id/execute')
  async execute(@Param('id') key: string, @Req() request: Request) {
    const { id, payload } = await this.find(key);
    // Ce qui s'exécute est la demande stockée, immuable en base.
    const change = contract.priceChange.parse(payload);
    const actor = authOf(request);
    await this.approvals.execute(
      actor,
      id,
      { kind: 'price_tier_change', payload: payload as Record<string, unknown> },
      `price:${id}`,
      request.correlationId,
      (tx) =>
        this.pricing.apply(tx, change, {
          approvalId: id,
          actorId: actor.userId,
          correlationId: request.correlationId,
        }),
    );
    return reply(request, idOutput, { id });
  }
}
