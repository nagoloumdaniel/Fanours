import { Body, Controller, Get, Inject, Param, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { reply } from '../../common/http.js';
import { authOf } from '../auth/auth.controller.js';
import { Access } from '../auth/auth.guard.js';
import { throttle } from '../catalog/catalog.controller.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { idOutput, idParam } from '../catalog/contracts.js';
import { ApprovalService } from '../rbac/approval.service.js';
import { CouponsService } from '../coupons/coupons.service.js';
import { FxService } from '../fx/fx.js';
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
    @Inject(FxService) private readonly fx: FxService,
  ) {}

  @Get(':slug/tiers')
  async tiers(@Param('slug') slug: string, @Query() query: unknown, @Req() request: Request) {
    await throttle(this.deps, request);
    const { locale, currency } = tiersQuery.parse(query);
    const { item } = await this.catalog.publishedProduct(locale, slugParam.parse(slug));
    return reply(request, contract.publicTiersOutput, {
      currency,
      tiers: await this.pricing.tiers(item.id, currency),
    });
  }

  /** Prix public d'une quantité, calculé par le serveur. Les prix négociés passent par le panier. */
  @Get(':slug/price')
  async price(@Param('slug') slug: string, @Query() query: unknown, @Req() request: Request) {
    await throttle(this.deps, request);
    const input = contract.quoteQuery.parse(query);
    const { item } = await this.catalog.publishedProduct(input.locale, slugParam.parse(slug));
    const quoted = await this.pricing.quote({
      productId: item.id,
      variantId: input.variantId,
      channel: input.channel,
      currency: input.currency,
      quantity: input.quantity,
    });
    const converted =
      input.display && quoted.totalAmountMinor !== null
        ? await this.fx.display(
            { amountMinor: quoted.totalAmountMinor, currency: input.currency },
            input.display,
          )
        : null;
    return reply(request, contract.quoteOutput, {
      ...quoted,
      display: converted?.isIndicative
        ? { currency: converted.display.currency, totalMinor: converted.display.amountMinor }
        : null,
    });
  }
}

/** Tout changement de prix passe par une seconde personne (cahier §19, double contrôle). */
@Controller('v1/admin/price-changes')
export class PriceChangeController {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(ApprovalService) private readonly approvals: ApprovalService,
    @Inject(PricingService) private readonly pricing: PricingService,
    @Inject(CouponsService) private readonly coupons: CouponsService,
  ) {}

  @RequirePermission('price_tier', 'read')
  @Get()
  async pending(@Req() request: Request) {
    return reply(request, z.unknown(), await this.approvals.pending('price_tier_change'));
  }

  @RequirePermission('price_tier', 'create')
  @Post()
  async request(@Body() body: unknown, @Req() request: Request) {
    let change = contract.priceChange.parse(body);
    if (change.action === 'replace_tiers') {
      change = { ...change, expectedTierIds: await this.pricing.openTierIds(change) };
    } else if (change.action === 'set_order_minimum') {
      change = { ...change, expected: await this.pricing.orderMinimum(change) };
    }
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
    const { id } = await this.approvals.get('price_tier_change', idParam.parse(key));
    await this.approvals.approve(authOf(request), id, request.correlationId);
    return reply(request, idOutput, { id });
  }

  @RequirePermission('price_tier', 'update')
  @Post(':id/execute')
  async execute(@Param('id') key: string, @Req() request: Request) {
    const { id, payload } = await this.approvals.get('price_tier_change', idParam.parse(key));
    // Ce qui s'exécute est la demande stockée, immuable en base.
    const change = contract.priceChange.parse(payload);
    const actor = authOf(request);
    await this.approvals.execute(
      actor,
      id,
      { kind: 'price_tier_change', payload: payload as Record<string, unknown> },
      `price:${id}`,
      request.correlationId,
      (tx) => {
        const context = {
          approvalId: id,
          actorId: actor.userId,
          correlationId: request.correlationId,
        };
        return change.action === 'create_coupon' || change.action === 'update_coupon'
          ? this.coupons.apply(tx, change, context)
          : this.pricing.apply(tx, change, context);
      },
    );
    return reply(request, idOutput, { id });
  }
}
