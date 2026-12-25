import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { hashToken, newOpaqueToken } from '@fanours/db';
import type { Request, Response } from 'express';
import { isSecureCookie, type AppConfig } from '../../common/config.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { clientOf, reply } from '../../common/http.js';
import { rateLimit, RATE_LIMITS } from '../../common/rate-limit.js';
import { Access } from '../auth/auth.guard.js';
import { idParam } from '../catalog/contracts.js';
import { CartService, type CartOwner } from './cart.service.js';
import * as contract from './contracts.js';

const GUEST_DAYS = 30;

const cookieName = (config: AppConfig) =>
  isSecureCookie(config) ? '__Host-fanours_cart' : 'fanours_cart';

const cookieOptions = (config: AppConfig) => ({
  httpOnly: true,
  sameSite: 'lax' as const,
  path: '/',
  secure: isSecureCookie(config),
});

@Access('optional')
@Controller('v1/cart')
export class CartController {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(CartService) private readonly carts: CartService,
  ) {}

  @Get()
  async show(
    @Query() query: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const owner = await this.owner(request, response);
    return this.answer(request, query, owner);
  }

  @Post('lines')
  async add(
    @Body() body: unknown,
    @Query() query: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const input = contract.addLine.parse(body);
    const owner = await this.owner(request, response, true);
    const { notices } = await this.carts.add(owner, input);
    return this.answer(request, query, owner, notices);
  }

  @Patch('lines/:id')
  async update(
    @Param('id') key: string,
    @Body() body: unknown,
    @Query() query: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { quantity } = contract.updateLine.parse(body);
    const owner = await this.owner(request, response);
    const { notices } = await this.carts.update(owner, idParam.parse(key), quantity);
    return this.answer(request, query, owner, notices);
  }

  @Delete('lines/:id')
  async remove(
    @Param('id') key: string,
    @Query() query: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const owner = await this.owner(request, response);
    await this.carts.remove(owner, idParam.parse(key));
    return this.answer(request, query, owner);
  }

  private async answer(
    request: Request,
    query: unknown,
    owner: CartOwner,
    notices: readonly contract.CartNotice[] = [],
  ) {
    const { locale, display } = contract.cartQuery.parse(query);
    return reply(
      request,
      contract.cartOutput,
      await this.carts.view(owner, locale, display, notices),
    );
  }

  /** Le cookie invité naît au premier ajout ; il ne sert plus une fois connecté. */
  private async owner(request: Request, response: Response, create = false): Promise<CartOwner> {
    const { config, redis } = this.deps;
    await rateLimit(redis, `cart:${clientOf(request, config.logHashKey).ipHash}`, RATE_LIMITS.cart);
    const userId = request.auth?.userId ?? null;
    let token = (request.cookies as Partial<Record<string, string>>)[cookieName(config)];
    if (!token && create && userId === null) {
      token = newOpaqueToken();
      response.cookie(cookieName(config), token, {
        ...cookieOptions(config),
        maxAge: GUEST_DAYS * 86_400_000,
      });
    }
    const tokenHash = token ? hashToken(token) : null;
    if (token && userId !== null) response.clearCookie(cookieName(config), cookieOptions(config));
    return { userId, tokenHash };
  }
}
