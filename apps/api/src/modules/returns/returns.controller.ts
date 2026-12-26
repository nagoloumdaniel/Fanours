import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { reply } from '../../common/http.js';
import { RATE_LIMITS, rateLimit } from '../../common/rate-limit.js';
import { authOf } from '../auth/auth.controller.js';
import { idOutput, idParam } from '../catalog/contracts.js';
import { RequirePermission, RequireStaff } from '../rbac/rbac.guard.js';
import { RbacService } from '../rbac/rbac.service.js';
import * as contract from './contracts.js';
import { ReturnsService } from './returns.service.js';

const done = z.strictObject({ done: z.boolean() });

@Controller('v1')
export class ReturnsController {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(ReturnsService) private readonly returns: ReturnsService,
  ) {}

  @Get('orders/:id/aftersales')
  async list(@Param('id') key: string, @Req() request: Request) {
    const found = await this.returns.ofOrder(authOf(request).userId, idParam.parse(key));
    return reply(request, contract.aftersales, found);
  }

  @Post('orders/:id/returns')
  async ask(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const input = contract.returnBody.parse(body);
    const userId = await this.buyer(request);
    const made = await this.returns.request(
      userId,
      idParam.parse(key),
      input,
      request.correlationId,
    );
    return reply(request, idOutput, made);
  }

  @Post('orders/:id/disputes')
  async open(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const input = contract.disputeBody.parse(body);
    const userId = await this.buyer(request);
    const made = await this.returns.open(userId, idParam.parse(key), input, request.correlationId);
    return reply(request, idOutput, made);
  }

  @Post('disputes/:id/messages')
  async message(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const input = contract.buyerMessage.parse(body);
    const userId = await this.buyer(request);
    const made = await this.returns.message(
      userId,
      idParam.parse(key),
      input,
      'buyer',
      request.correlationId,
    );
    return reply(request, idOutput, made);
  }

  private async buyer(request: Request): Promise<string> {
    const { userId } = authOf(request);
    await rateLimit(this.deps.redis, `checkout:${userId}`, RATE_LIMITS.checkout);
    return userId;
  }
}

@Controller('v1/admin')
export class ReturnsAdminController {
  constructor(
    @Inject(ReturnsService) private readonly returns: ReturnsService,
    @Inject(RbacService) private readonly rbac: RbacService,
  ) {}

  @RequirePermission('order', 'read')
  @Get('returns')
  async list(@Query() query: unknown, @Req() request: Request) {
    const { page } = contract.listQuery.parse(query);
    const found = await this.returns.returns(undefined, page);
    return reply(request, z.array(contract.returnView), found);
  }

  /** La finance n'a pas `order:update` : le droit se juge selon l'étape. */
  @RequireStaff()
  @Post('returns/:id/status')
  @HttpCode(200)
  async move(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    await this.returns.move(
      authOf(request),
      idParam.parse(key),
      contract.returnMove.parse(body),
      request.correlationId,
    );
    return reply(request, done, { done: true });
  }

  @RequirePermission('order', 'read')
  @Get('disputes')
  async disputes(@Query() query: unknown, @Req() request: Request) {
    const { page } = contract.listQuery.parse(query);
    const internal = await this.rbac.seesConfidential(authOf(request));
    return reply(
      request,
      z.array(contract.disputeView),
      await this.returns.disputes({ internal, page, reader: authOf(request).userId }),
    );
  }

  @RequirePermission('order', 'update')
  @Post('disputes/:id/messages')
  async message(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const input = contract.staffMessage.parse(body);
    const actor = authOf(request).userId;
    const made = await this.returns.message(
      actor,
      idParam.parse(key),
      input,
      'team',
      request.correlationId,
    );
    return reply(request, idOutput, made);
  }

  @RequirePermission('order', 'update')
  @Post('disputes/:id/escalate')
  @HttpCode(200)
  async escalate(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const change = contract.escalation.parse(body);
    const actor = authOf(request).userId;
    await this.returns.settle(actor, idParam.parse(key), change, request.correlationId);
    return reply(request, done, { done: true });
  }

  @RequirePermission('order', 'update')
  @Post('disputes/:id/close')
  @HttpCode(200)
  async close(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const change = contract.closing.parse(body);
    const actor = authOf(request).userId;
    await this.returns.settle(actor, idParam.parse(key), change, request.correlationId);
    return reply(request, done, { done: true });
  }
}
