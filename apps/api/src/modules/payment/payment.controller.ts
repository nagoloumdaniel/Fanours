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
  type RawBodyRequest,
} from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { writeAudit } from '../../common/audit.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { reply } from '../../common/http.js';
import { rateLimit, RATE_LIMITS } from '../../common/rate-limit.js';
import { authOf } from '../auth/auth.controller.js';
import { Access } from '../auth/auth.guard.js';
import { throttle } from '../catalog/catalog.controller.js';
import { idOutput, idParam } from '../catalog/contracts.js';
import { RequirePermission } from '../rbac/rbac.guard.js';
import * as contract from './contracts.js';
import { InvoiceService } from './invoice.service.js';
import { PaymentService } from './payment.service.js';
import { providerFor, SIGNATURE_HEADER } from './provider.js';
import { refundInput, RefundService } from './refund.service.js';
import { WebhookService } from './webhook.service.js';

/** Session complète exigée, sauf annotation : un paiement appartient à un compte. */
@Controller('v1')
export class PaymentController {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(PaymentService) private readonly payments: PaymentService,
    @Inject(WebhookService) private readonly webhooks: WebhookService,
    @Inject(InvoiceService) private readonly invoices: InvoiceService,
  ) {}

  @Post('orders/:id/payment')
  async initiate(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const { locale } = contract.initiationInput.parse(body ?? {});
    const userId = await this.buyer(request);
    const started = await this.payments.initiate(
      userId,
      idParam.parse(key),
      request.correlationId,
      locale,
    );
    return reply(request, contract.initiation, started);
  }

  @Get('orders/:id/payment')
  async status(@Param('id') key: string, @Req() request: Request) {
    const found = await this.payments.status(authOf(request).userId, idParam.parse(key));
    return reply(request, contract.paymentStatus, found);
  }

  @Post('orders/:id/retry')
  @HttpCode(200)
  async retry(@Param('id') key: string, @Req() request: Request) {
    const userId = await this.buyer(request);
    const found = await this.payments.retry(userId, idParam.parse(key), request.correlationId);
    return reply(request, contract.paymentStatus, found);
  }

  /** Bac à sable seulement : ces deux routes répondent 404 ailleurs. */
  @Get('sandbox/payments/:id')
  async sandbox(@Param('id') key: string, @Req() request: Request) {
    const found = await this.payments.sandboxPayment(authOf(request).userId, idParam.parse(key));
    const { id, orderId, orderNumber, status, currency, amountMinor } = found;
    return reply(request, contract.sandboxPayment, {
      id,
      orderId,
      orderNumber,
      status,
      currency,
      amountMinor,
    });
  }

  @Post('sandbox/payments/:id')
  @HttpCode(200)
  async simulate(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const { outcome } = contract.sandboxInput.parse(body);
    const userId = await this.buyer(request);
    const found = await this.payments.simulate(
      userId,
      idParam.parse(key),
      outcome,
      request.correlationId,
    );
    return reply(request, contract.paymentStatus, found);
  }

  /** Appel du prestataire : la signature du corps brut tient lieu d'authentification. */
  @Access('signed')
  @Post('webhooks/payment')
  @HttpCode(200)
  async webhook(@Req() request: RawBodyRequest<Request>) {
    await throttle(this.deps, request);
    const ack = await this.webhooks.receive(
      request.rawBody?.toString('utf8') ?? '',
      request.get(providerFor(this.deps.config)?.signatureHeader ?? SIGNATURE_HEADER),
      request.correlationId,
    );
    return reply(request, contract.webhookAck, ack);
  }

  @Get('invoices')
  async list(@Query() query: unknown, @Req() request: Request) {
    const { order } = z.strictObject({ order: z.uuid().optional() }).parse(query);
    return reply(request, contract.invoiceList, {
      invoices: await this.invoices.list(authOf(request).userId, order),
    });
  }

  @Post('invoices/:id/link')
  @HttpCode(200)
  async link(@Param('id') key: string, @Req() request: Request) {
    const userId = await this.buyer(request);
    return reply(request, contract.link, await this.invoices.link(userId, idParam.parse(key)));
  }

  @Access('signed')
  @Get('documents/:id')
  @Header('X-Robots-Tag', 'noindex')
  async download(@Param('id') key: string, @Query() query: unknown, @Req() request: Request) {
    await throttle(this.deps, request);
    const { expires, signature } = z
      .strictObject({ expires: z.coerce.number().int(), signature: z.string().max(128) })
      .parse(query);
    const { content, fileName } = await this.invoices.download(
      idParam.parse(key),
      expires,
      signature,
    );
    return new StreamableFile(content, {
      type: 'application/pdf',
      disposition: `attachment; filename="${fileName}"`,
    });
  }

  private async buyer(request: Request): Promise<string> {
    const { userId } = authOf(request);
    await rateLimit(this.deps.redis, `checkout:${userId}`, RATE_LIMITS.checkout);
    return userId;
  }
}

/** Finance : double contrôle et second facteur sur chaque remboursement. */
@Controller('v1/admin')
export class RefundController {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(RefundService) private readonly refunds: RefundService,
    @Inject(InvoiceService) private readonly invoices: InvoiceService,
  ) {}

  @RequirePermission('refund', 'create')
  @Post('orders/:id/refunds')
  async request(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const created = await this.refunds.request(
      authOf(request),
      idParam.parse(key),
      refundInput.parse(body),
      request.correlationId,
    );
    return reply(request, idOutput, created);
  }

  @RequirePermission('refund', 'approve')
  @Post('refunds/approvals/:id/approve')
  @HttpCode(200)
  async approve(@Param('id') key: string, @Req() request: Request) {
    const done = await this.refunds.approve(
      authOf(request),
      idParam.parse(key),
      request.correlationId,
    );
    return reply(request, idOutput, done);
  }

  @RequirePermission('refund', 'refund')
  @Post('refunds/approvals/:id/execute')
  @HttpCode(200)
  async execute(@Param('id') key: string, @Req() request: Request) {
    const done = await this.refunds.execute(
      authOf(request),
      idParam.parse(key),
      request.correlationId,
    );
    return reply(request, idOutput, done);
  }

  /** Reprise d'un envoi resté en attente. */
  @RequirePermission('refund', 'refund')
  @Post('refunds/:id/send')
  @HttpCode(200)
  async send(@Param('id') key: string, @Req() request: Request) {
    const id = idParam.parse(key);
    await this.refunds.send(id, request.correlationId);
    await writeAudit(this.deps.db, {
      action: 'refund.sent',
      objectType: 'refund',
      objectId: id,
      actorId: authOf(request).userId,
      correlationId: request.correlationId,
    });
    return reply(request, idOutput, { id });
  }

  @RequirePermission('refund', 'read')
  @Get('invoices')
  async list(@Req() request: Request) {
    return reply(request, contract.invoiceList, {
      invoices: await this.invoices.list(undefined),
    });
  }
}
