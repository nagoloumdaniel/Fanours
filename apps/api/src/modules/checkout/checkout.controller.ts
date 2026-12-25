import type { OrderRole } from '@fanours/domain';
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { reply } from '../../common/http.js';
import { ApiError } from '../../common/errors.js';
import { rateLimit, RATE_LIMITS } from '../../common/rate-limit.js';
import { authOf } from '../auth/auth.controller.js';
import { Access } from '../auth/auth.guard.js';
import { throttle } from '../catalog/catalog.controller.js';
import { idParam } from '../catalog/contracts.js';
import { RequirePermission, RequireStaff } from '../rbac/rbac.guard.js';
import { CheckoutService, type Buyer } from './checkout.service.js';
import * as contract from './contracts.js';

/** Session complète exigée : une commande appartient à un compte. */
@Controller('v1')
export class CheckoutController {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(CheckoutService) private readonly checkout: CheckoutService,
  ) {}

  /** Pays qui ont des données : le site les ajoute à la liste ISO (dont le pays fictif local). */
  @Access('public')
  @Get('checkout/countries')
  async countries(@Req() request: Request) {
    await throttle(this.deps, request);
    return reply(request, contract.countryList, {
      countries: await this.checkout.countries(),
    });
  }

  @Post('checkout/quote')
  @HttpCode(200)
  async quote(@Body() body: unknown, @Query() query: unknown, @Req() request: Request) {
    const input = contract.quoteInput.parse(body);
    const buyer = await this.buyer(request, query);
    const { display } = contract.checkoutQuery.parse(query);
    const priced = await this.checkout.price(buyer, input.country, input.couponCode, display);
    return reply(request, contract.checkoutQuote, priced.quote);
  }

  @Post('orders')
  async order(@Body() body: unknown, @Query() query: unknown, @Req() request: Request) {
    const input = contract.orderInput.parse(body);
    const buyer = await this.buyer(request, query);
    return reply(request, contract.created, await this.checkout.order(buyer, input));
  }

  @Get('orders')
  async orders(@Req() request: Request) {
    return reply(request, contract.orderList, {
      orders: await this.checkout.list(authOf(request).userId),
    });
  }

  @Get('orders/:id')
  async detail(@Param('id') key: string, @Req() request: Request) {
    const found = await this.checkout.detail(authOf(request).userId, idParam.parse(key));
    return reply(request, contract.orderDetail, found);
  }

  @Post('orders/:id/cancel')
  @HttpCode(200)
  async cancel(@Param('id') key: string, @Req() request: Request) {
    const { userId } = authOf(request);
    await rateLimit(this.deps.redis, `checkout:${userId}`, RATE_LIMITS.checkout);
    await this.checkout.cancel(idParam.parse(key), {
      userId,
      staff: false,
      roles: [],
      correlationId: request.correlationId,
    });
    return reply(request, z.object({ cancelled: z.boolean() }), { cancelled: true });
  }

  /** Support et gestion des commandes : le rôle est contrôlé par la machine d'états. */
  @RequireStaff()
  @Post('admin/orders/:id/cancel')
  @HttpCode(200)
  async cancelForCustomer(@Param('id') key: string, @Req() request: Request) {
    const { userId, roles } = authOf(request);
    const allowed = roles.flatMap((role): OrderRole[] => {
      if (role === 'super_admin') return ['order_manager'];
      return role === 'support_agent' || role === 'order_manager' ? [role] : [];
    });
    if (allowed.length === 0) throw new ApiError('forbidden');
    await this.checkout.cancel(idParam.parse(key), {
      userId,
      staff: true,
      roles: allowed,
      correlationId: request.correlationId,
    });
    return reply(request, z.object({ cancelled: z.boolean() }), { cancelled: true });
  }

  @Post('quote-requests')
  async requestQuote(@Body() body: unknown, @Query() query: unknown, @Req() request: Request) {
    const input = contract.quoteRequestInput.parse(body);
    const buyer = await this.buyer(request, query);
    return reply(request, contract.created, await this.checkout.requestQuote(buyer, input));
  }

  @Get('quote-requests')
  async quoteRequests(@Req() request: Request) {
    return reply(request, contract.quoteRequestList, {
      requests: await this.checkout.quoteRequests(authOf(request).userId),
    });
  }

  @RequirePermission('order', 'read')
  @Get('admin/quote-requests')
  async allQuoteRequests(@Req() request: Request) {
    return reply(request, z.unknown(), await this.checkout.quoteRequests());
  }

  private async buyer(request: Request, query: unknown): Promise<Buyer> {
    const { userId, email } = authOf(request);
    await rateLimit(this.deps.redis, `checkout:${userId}`, RATE_LIMITS.checkout);
    const { locale } = contract.checkoutQuery.parse(query);
    return { userId, email, locale, correlationId: request.correlationId };
  }
}
