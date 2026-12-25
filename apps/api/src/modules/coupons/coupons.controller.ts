import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { adminWrite } from '../../common/admin-write.js';
import { assertCurrency } from '../../common/currency.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import { clientOf, reply } from '../../common/http.js';
import { rateLimit, RATE_LIMITS } from '../../common/rate-limit.js';
import { Access } from '../auth/auth.guard.js';
import { idOutput, idParam } from '../catalog/contracts.js';
import { PricingService } from '../pricing/pricing.service.js';
import { RequirePermission } from '../rbac/rbac.guard.js';
import * as contract from './contracts.js';
import { CouponsService } from './coupons.service.js';

@Access('public')
@Controller('v1/coupons')
export class CouponsController {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(PricingService) private readonly pricing: PricingService,
    @Inject(CouponsService) private readonly coupons: CouponsService,
  ) {}

  /** Aperçu de la remise. La commande la recalcule. */
  @Post('validate')
  @HttpCode(200)
  async validate(@Body() body: unknown, @Req() request: Request) {
    const { ipHash } = clientOf(request, this.deps.config.logHashKey);
    await rateLimit(this.deps.redis, `coupon:${ipHash}`, RATE_LIMITS.coupon);
    const { code, currency, channel, lines } = contract.validateInput.parse(body);
    await assertCurrency(this.deps.db, currency);
    let subtotalMinor = 0;
    for (const line of lines) {
      const quoted = await this.pricing.quote({ ...line, channel, currency });
      if (!quoted.allowed || quoted.totalAmountMinor === null) {
        throw new ApiError('validation_failed');
      }
      subtotalMinor += quoted.totalAmountMinor;
    }
    const result = await this.coupons.evaluate(code, subtotalMinor, currency);
    return reply(request, contract.validateOutput, {
      valid: result.valid,
      reason: result.valid ? null : result.reason,
      currency,
      subtotalMinor,
      discountMinor: result.discountMinor,
    });
  }
}

/** La création et la modification passent par `v1/admin/price-changes`. */
@Controller('v1/admin/coupons')
export class CouponsAdminController {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(CouponsService) private readonly coupons: CouponsService,
  ) {}

  @RequirePermission('price_tier', 'read')
  @Get()
  async list(@Query() query: unknown, @Req() request: Request) {
    return reply(request, z.unknown(), await this.coupons.list(contract.couponList.parse(query)));
  }

  @RequirePermission('price_tier', 'update')
  @Post(':id/disable')
  async disable(@Param('id') key: string, @Req() request: Request) {
    const id = idParam.parse(key);
    const result = await adminWrite(
      this.deps,
      request,
      { action: 'coupon.disabled', objectType: 'coupon' },
      (tx) => this.coupons.disable(tx, id),
    );
    return reply(request, idOutput, result);
  }
}
