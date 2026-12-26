import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  StreamableFile,
  UseInterceptors,
  type RawBodyRequest,
} from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { reply } from '../../common/http.js';
import { authOf } from '../auth/auth.controller.js';
import { UploadBody } from '../business/upload-body.js';
import { Access } from '../auth/auth.guard.js';
import { throttle } from '../catalog/catalog.controller.js';
import { idOutput, idParam } from '../catalog/contracts.js';
import { RequirePermission, RequireStaff } from '../rbac/rbac.guard.js';
import { RbacService } from '../rbac/rbac.service.js';
import * as contract from './contracts.js';
import { OrderDocumentsService } from './order-documents.service.js';
import { CARRIER_SIGNATURE_HEADER } from './provider.js';
import { ShipmentService } from './shipment.service.js';

const signed = z.strictObject({ expires: z.coerce.number().int(), signature: z.string().max(128) });
const done = z.strictObject({ done: z.boolean() });
const ack = z.strictObject({ received: z.literal(true), duplicate: z.boolean() });

@Controller('v1')
export class ShipmentController {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(ShipmentService) private readonly shipments: ShipmentService,
    @Inject(OrderDocumentsService) private readonly documents: OrderDocumentsService,
  ) {}

  @Get('orders/:id/shipment')
  async mine(@Param('id') key: string, @Req() request: Request) {
    const found = await this.shipments.view(idParam.parse(key), authOf(request).userId);
    return reply(request, contract.buyerShipment, { shipment: found.shipment });
  }

  @Post('orders/:id/shipment/documents/:kind')
  @HttpCode(200)
  async documentLink(
    @Param('id') key: string,
    @Param('kind') kind: string,
    @Body() body: unknown,
    @Req() request: Request,
  ) {
    const { locale } = contract.linkBody.parse(body ?? {});
    const url = await this.shipments.documentLink(
      idParam.parse(key),
      contract.documentKind.parse(kind),
      locale,
      { userId: authOf(request).userId, buyer: true, correlationId: request.correlationId },
    );
    return reply(request, contract.link, url);
  }

  @Access('signed')
  @Get('shipment-documents/:id/:kind/:locale')
  @Header('X-Robots-Tag', 'noindex')
  async download(
    @Param('id') key: string,
    @Param('kind') kind: string,
    @Param('locale') locale: string,
    @Query() query: unknown,
    @Req() request: Request,
  ) {
    await throttle(this.deps, request);
    const { expires, signature } = signed.parse(query);
    const { content, fileName } = await this.shipments.document(
      idParam.parse(key),
      contract.documentKind.parse(kind),
      contract.documentLocale.parse(locale),
      expires,
      signature,
    );
    return new StreamableFile(content, {
      type: 'application/pdf',
      disposition: `attachment; filename="${fileName}"`,
    });
  }

  @Access('signed')
  @Get('order-document-files/:id')
  @Header('X-Robots-Tag', 'noindex')
  async documentFile(@Param('id') key: string, @Query() query: unknown, @Req() request: Request) {
    await throttle(this.deps, request);
    const { expires, signature } = signed.parse(query);
    const file = await this.documents.download(idParam.parse(key), expires, signature);
    return new StreamableFile(file.content, {
      type: file.type,
      disposition: `attachment; filename="${file.fileName}"`,
    });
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
  constructor(
    @Inject(ShipmentService) private readonly shipments: ShipmentService,
    @Inject(OrderDocumentsService) private readonly documents: OrderDocumentsService,
    @Inject(RbacService) private readonly rbac: RbacService,
  ) {}

  /** Corps brut : le fichier lui-même, son type dans `Content-Type`. */
  @RequirePermission('order', 'update')
  @Post('orders/:id/documents')
  @UseInterceptors(UploadBody)
  async upload(
    @Param('id') key: string,
    @Body() body: unknown,
    @Query() query: unknown,
    @Req() request: Request,
  ) {
    const created = await this.documents.upload(
      authOf(request).userId,
      idParam.parse(key),
      {
        ...contract.orderDocumentQuery.parse(query),
        type: request.get('content-type') ?? '',
        content: body,
      },
      request.correlationId,
    );
    return reply(request, idOutput, created);
  }

  @RequirePermission('customs_document', 'read')
  @Post('order-documents/:id/link')
  @HttpCode(200)
  async documentFileLink(@Param('id') key: string, @Req() request: Request) {
    const url = await this.documents.link(
      authOf(request).userId,
      idParam.parse(key),
      request.correlationId,
    );
    return reply(request, contract.link, url);
  }

  @RequirePermission('customs_document', 'approve')
  @Post('order-documents/:id/validate')
  @HttpCode(200)
  async validate(@Param('id') key: string, @Req() request: Request) {
    await this.documents.validate(
      authOf(request).userId,
      idParam.parse(key),
      request.correlationId,
    );
    return reply(request, done, { done: true });
  }

  /** Le rôle exact est jugé par la machine d'états (revue commerciale ou conformité). */
  @RequireStaff()
  @Post('orders/:id/confirm')
  @HttpCode(200)
  async confirm(@Param('id') key: string, @Req() request: Request) {
    await this.shipments.confirm(authOf(request), idParam.parse(key), request.correlationId);
    return reply(request, done, { done: true });
  }

  @RequirePermission('order', 'read')
  @Get('shipments')
  async board(@Req() request: Request) {
    return reply(request, contract.board, { orders: await this.shipments.board() });
  }

  @RequirePermission('order', 'read')
  @Get('orders/:id/shipment')
  async detail(@Param('id') key: string, @Req() request: Request) {
    const id = idParam.parse(key);
    const found = await this.shipments.view(id);
    const order = await this.shipments.summary(id);
    // Le dossier d'export porte l'adresse et l'identifiant fiscal de l'importateur.
    const confidential = await this.rbac.seesConfidential(authOf(request));
    return reply(request, contract.adminShipment, {
      order,
      ...found,
      shipment:
        found.shipment && !confidential
          ? { ...found.shipment, dossier: undefined }
          : found.shipment,
      documents: await this.documents.list(id),
    });
  }

  @RequirePermission('order', 'update')
  @Post('orders/:id/shipment/documents/:kind')
  @HttpCode(200)
  async documentLink(
    @Param('id') key: string,
    @Param('kind') kind: string,
    @Body() body: unknown,
    @Req() request: Request,
  ) {
    const { locale } = contract.linkBody.parse(body ?? {});
    const url = await this.shipments.documentLink(
      idParam.parse(key),
      contract.documentKind.parse(kind),
      locale,
      { userId: authOf(request).userId, buyer: false, correlationId: request.correlationId },
    );
    return reply(request, contract.link, url);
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
      authOf(request).userId,
      idParam.parse(key),
      contract.sandboxEvent.parse(body),
      request.correlationId,
    );
    return reply(request, done, { done: true });
  }
}
