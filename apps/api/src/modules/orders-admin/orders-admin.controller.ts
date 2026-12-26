import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { ApiError } from '../../common/errors.js';
import { reply } from '../../common/http.js';
import { authOf } from '../auth/auth.controller.js';
import { idParam } from '../catalog/contracts.js';
import { RequirePermission } from '../rbac/rbac.guard.js';
import { RbacService } from '../rbac/rbac.service.js';
import * as contract from './contracts.js';
import { OrdersAdminService } from './orders-admin.service.js';

const done = z.strictObject({ done: z.boolean() });

@Controller('v1/admin')
export class OrdersAdminController {
  constructor(
    @Inject(OrdersAdminService) private readonly orders: OrdersAdminService,
    @Inject(RbacService) private readonly rbac: RbacService,
  ) {}

  @RequirePermission('order', 'read')
  @Get('orders')
  async list(@Query() query: unknown, @Req() request: Request) {
    const filter = contract.listQuery.parse(query);
    return reply(request, z.unknown(), await this.orders.list(filter));
  }

  @RequirePermission('order', 'read')
  @Get('orders/:id')
  async detail(@Param('id') key: string, @Req() request: Request) {
    const actor = authOf(request);
    const confidential = await this.rbac.seesConfidential(actor);
    const found = await this.orders.detail(actor, idParam.parse(key), confidential);
    return reply(request, z.unknown(), found);
  }

  @RequirePermission('order', 'export')
  @Post('orders/export')
  @HttpCode(200)
  async export(@Body() body: unknown, @Req() request: Request) {
    const filters = contract.exportInput.parse(body);
    const file = await this.orders.export(authOf(request), filters, request.correlationId);
    return reply(request, z.strictObject({ csv: z.string(), truncated: z.boolean() }), file);
  }

  /** Écrire une note demande aussi le droit de les lire. */
  @RequirePermission('order', 'update')
  @Post('orders/:id/notes')
  async note(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const actor = authOf(request);
    const { body: note } = contract.noteInput.parse(body);
    if (!(await this.rbac.seesConfidential(actor))) throw new ApiError('forbidden');
    await this.orders.addNote(actor, idParam.parse(key), note, request.correlationId);
    return reply(request, done, { done: true });
  }

  /** La machine d'états décide par rôle : le support clôt sans droit `order:update`. */
  @RequirePermission('order', 'read')
  @Post('orders/:id/transitions')
  @HttpCode(200)
  async transition(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const { transitionId } = contract.transitionInput.parse(body);
    await this.orders.transition(
      authOf(request),
      idParam.parse(key),
      transitionId,
      request.correlationId,
    );
    return reply(request, done, { done: true });
  }
}
