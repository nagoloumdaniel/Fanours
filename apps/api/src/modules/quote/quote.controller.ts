import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { reply } from '../../common/http.js';
import { RATE_LIMITS, rateLimit } from '../../common/rate-limit.js';
import { authOf } from '../auth/auth.controller.js';
import { idParam } from '../catalog/contracts.js';
import { RequirePermission } from '../rbac/rbac.guard.js';
import { RbacService } from '../rbac/rbac.service.js';
import { created } from '../checkout/contracts.js';
import * as contract from './contracts.js';
import { QuoteService } from './quote.service.js';

const done = z.strictObject({ done: z.boolean() });
const revisionParam = z.coerce.number().int().min(1).max(10_000);

/** Côté acheteur : la liste et la demande restent dans le tunnel de commande. */
@Controller('v1/quote-requests')
export class QuoteController {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(QuoteService) private readonly quotes: QuoteService,
  ) {}

  @Get(':id')
  async detail(@Param('id') key: string, @Req() request: Request) {
    const found = await this.quotes.detail(idParam.parse(key), authOf(request).userId);
    return reply(request, contract.detail, found);
  }

  @Post(':id/messages')
  async message(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const input = contract.messageInput.parse(body);
    const userId = await this.owner(request);
    await this.quotes.message(userId, idParam.parse(key), input, 'buyer');
    return reply(request, done, { done: true });
  }

  @Post(':id/accept')
  async accept(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const input = contract.acceptInput.parse(body);
    const userId = await this.owner(request);
    const { email } = authOf(request);
    const order = await this.quotes.accept(
      { userId, email, correlationId: request.correlationId },
      idParam.parse(key),
      input,
    );
    return reply(request, created, order);
  }

  @Post(':id/reject')
  @HttpCode(200)
  async reject(@Param('id') key: string, @Req() request: Request) {
    const userId = await this.owner(request);
    await this.quotes.reject(userId, idParam.parse(key), request.correlationId);
    return reply(request, done, { done: true });
  }

  private async owner(request: Request): Promise<string> {
    const { userId } = authOf(request);
    await rateLimit(this.deps.redis, `checkout:${userId}`, RATE_LIMITS.checkout);
    return userId;
  }
}

/** Côté équipe commerciale : rédiger et envoyer sont deux personnes. */
@Controller('v1/admin/quote-requests')
export class QuoteAdminController {
  constructor(
    @Inject(QuoteService) private readonly quotes: QuoteService,
    @Inject(RbacService) private readonly rbac: RbacService,
  ) {}

  @RequirePermission('order', 'read')
  @Get(':id')
  async detail(@Param('id') key: string, @Req() request: Request) {
    const internal = await this.rbac.seesConfidential(authOf(request));
    const found = await this.quotes.detail(idParam.parse(key), undefined, internal);
    return reply(request, contract.detail, found);
  }

  @RequirePermission('order', 'create')
  @Post(':id/revisions')
  async draft(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const created = await this.quotes.draft(
      authOf(request).userId,
      idParam.parse(key),
      contract.revisionInput.parse(body),
      request.correlationId,
    );
    return reply(request, z.strictObject({ revisionNo: z.number().int() }), created);
  }

  @RequirePermission('order', 'create')
  @Post(':id/revisions/:revision/send')
  @HttpCode(200)
  async send(
    @Param('id') key: string,
    @Param('revision') revision: string,
    @Req() request: Request,
  ) {
    await this.quotes.send(
      authOf(request).userId,
      idParam.parse(key),
      revisionParam.parse(revision),
      request.correlationId,
    );
    return reply(request, done, { done: true });
  }

  @RequirePermission('order', 'create')
  @Post(':id/messages')
  async message(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const input = contract.staffMessageInput.parse(body);
    await this.quotes.message(authOf(request).userId, idParam.parse(key), input, 'team');
    return reply(request, done, { done: true });
  }
}
