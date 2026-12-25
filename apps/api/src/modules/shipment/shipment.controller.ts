import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  type RawBodyRequest,
} from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { reply } from '../../common/http.js';
import { authOf } from '../auth/auth.controller.js';
import { Access } from '../auth/auth.guard.js';
import { throttle } from '../catalog/catalog.controller.js';
import { idOutput, idParam } from '../catalog/contracts.js';
import { RequirePermission, RequireStaff } from '../rbac/rbac.guard.js';
import * as contract from './contracts.js';
import { CARRIER_SIGNATURE_HEADER } from './provider.js';
import { ShipmentService } from './shipment.service.js';

const done = z.strictObject({ done: z.boolean() });
const ack = z.strictObject({ received: z.literal(true), duplicate: z.boolean() });

@Controller('v1')
export class ShipmentController {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(ShipmentService) private readonly shipments: ShipmentService,
  ) {}

  @Get('orders/:id/shipment')
  async mine(@Param('id') key: string, @Req() request: Request) {
    const found = await this.shipments.view(idParam.parse(key), authOf(request).userId);
    return reply(request, contract.buyerShipment, { shipment: found.shipment });
  }

  /** Appel du transporteur : la signature du corps brut tient lieu d'authentification. */
  @Access('signed')
  @Post('webhooks/shipping')
  @HttpCode(200)
  async webhook(@Req() request: RawBodyRequest<Request>) {
    await throttle(this.deps, request);
    const received = await this.shipments.receive(
      request.rawBody?.toString('utf8') ?? '',
      request.get(CARRIER_SIGNATURE_HEADER),
      request.correlationId,
    );
    return reply(request, ack, received);
  }
}

@Controller('v1/admin')
export class ShipmentAdminController {
  constructor(@Inject(ShipmentService) private readonly shipments: ShipmentService) {}

  /** Le rôle exact est jugé par la machine d'états (revue commerciale ou conformité). */
  @RequireStaff()
  @Post('orders/:id/confirm')
  @HttpCode(200)
  async confirm(@Param('id') key: string, @Req() request: Request) {
    await this.shipments.confirm(authOf(request), idParam.parse(key), request.correlationId);
    return reply(request, done, { done: true });
  }

  @RequirePermission('order', 'read')
  @Get('orders/:id/shipment')
  async detail(@Param('id') key: string, @Req() request: Request) {
    const found = await this.shipments.view(idParam.parse(key));
    return reply(request, contract.adminShipment, found);
  }

  @RequirePermission('order', 'update')
  @Post('orders/:id/shipment')
  async dispatch(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const created = await this.shipments.dispatch(
      authOf(request),
      idParam.parse(key),
      contract.dispatchBody.parse(body),
      request.correlationId,
    );
    return reply(request, idOutput, created);
  }

  @RequirePermission('order', 'update')
  @Post('shipments/:id/sandbox-events')
  @HttpCode(200)
  async simulate(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    await this.shipments.simulate(
      idParam.parse(key),
      contract.sandboxEvent.parse(body),
      request.correlationId,
    );
    return reply(request, done, { done: true });
  }
}
