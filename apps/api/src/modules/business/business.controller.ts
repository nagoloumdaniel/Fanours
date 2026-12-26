import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
  StreamableFile,
  UseInterceptors,
} from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { reply } from '../../common/http.js';
import { RATE_LIMITS, rateLimit } from '../../common/rate-limit.js';
import { authOf } from '../auth/auth.controller.js';
import { Access } from '../auth/auth.guard.js';
import { throttle } from '../catalog/catalog.controller.js';
import { idOutput, idParam } from '../catalog/contracts.js';
import { ApprovalService } from '../rbac/approval.service.js';
import { RequirePermission } from '../rbac/rbac.guard.js';
import { BusinessService } from './business.service.js';
import * as contract from './contracts.js';
import { UploadBody } from './upload-body.js';

const done = z.strictObject({ done: z.boolean() });

@Controller('v1')
export class BusinessController {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(BusinessService) private readonly business: BusinessService,
  ) {}

  @Get('business')
  async mine(@Req() request: Request) {
    return reply(request, contract.mine, {
      account: await this.business.mine(authOf(request).userId),
    });
  }

  @Put('business')
  async save(@Body() body: unknown, @Req() request: Request) {
    const input = contract.profileInput.parse(body);
    const userId = await this.owner(request);
    await this.business.save(userId, input, request.correlationId);
    return reply(request, done, { done: true });
  }

  /** Corps brut : le fichier lui-même, son type dans `Content-Type`. */
  @Post('business/documents')
  @UseInterceptors(UploadBody)
  async upload(@Body() body: unknown, @Query() query: unknown, @Req() request: Request) {
    const { kind, name } = contract.uploadQuery.parse(query);
    const type = request.get('content-type') ?? '';
    const created = await this.business.upload(
      authOf(request).userId,
      { kind, name, type, content: body },
      request.correlationId,
    );
    return reply(request, idOutput, created);
  }

  @Delete('business/documents/:id')
  async remove(@Param('id') key: string, @Req() request: Request) {
    const userId = await this.owner(request);
    await this.business.remove(userId, idParam.parse(key), request.correlationId);
    return reply(request, done, { done: true });
  }

  @Access('signed')
  @Get('business-files/:id')
  @Header('X-Robots-Tag', 'noindex')
  async download(@Param('id') key: string, @Query() query: unknown, @Req() request: Request) {
    await throttle(this.deps, request);
    const { expires, signature } = z
      .strictObject({ expires: z.coerce.number().int(), signature: z.string().max(128) })
      .parse(query);
    const file = await this.business.download(idParam.parse(key), expires, signature);
    return new StreamableFile(file.content, {
      type: file.type,
      disposition: `attachment; filename="${file.fileName}"`,
    });
  }

  private async owner(request: Request): Promise<string> {
    const { userId } = authOf(request);
    await rateLimit(this.deps.redis, `checkout:${userId}`, RATE_LIMITS.checkout);
    return userId;
  }
}

/** Revue humaine. L'approbation demande deux personnes. */
@Controller('v1/admin')
export class BusinessAdminController {
  constructor(
    @Inject(BusinessService) private readonly business: BusinessService,
    @Inject(ApprovalService) private readonly approvals: ApprovalService,
  ) {}

  @RequirePermission('business_account', 'read')
  @Get('business-accounts')
  async queue(@Req() request: Request) {
    return reply(request, contract.queue, { accounts: await this.business.queue() });
  }

  @RequirePermission('business_account', 'update')
  @Get('business-accounts/:id')
  async file(@Param('id') key: string, @Req() request: Request) {
    return reply(request, contract.file, await this.business.file(idParam.parse(key)));
  }

  @RequirePermission('business_document', 'read')
  @Post('business-accounts/:id/documents/:documentId/link')
  @HttpCode(200)
  async link(
    @Param('id') key: string,
    @Param('documentId') documentKey: string,
    @Req() request: Request,
  ) {
    const link = await this.business.link(
      authOf(request).userId,
      idParam.parse(key),
      idParam.parse(documentKey),
      request.correlationId,
    );
    return reply(request, z.strictObject({ url: z.string() }), link);
  }

  @RequirePermission('business_account', 'update')
  @Post('business-accounts/:id/decision')
  @HttpCode(200)
  async decide(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    await this.business.decide(
      authOf(request).userId,
      idParam.parse(key),
      contract.decisionInput.parse(body),
      request.correlationId,
    );
    return reply(request, done, { done: true });
  }

  @RequirePermission('business_account', 'approve')
  @Post('business-accounts/:id/approval')
  async request(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const created = await this.business.requestApproval(
      authOf(request),
      idParam.parse(key),
      contract.approvalInput.parse(body),
      request.correlationId,
    );
    return reply(request, idOutput, created);
  }

  @RequirePermission('business_account', 'approve')
  @Get('business-approvals')
  async pending(@Req() request: Request) {
    return reply(request, z.unknown(), await this.approvals.pending('business_verification'));
  }

  @RequirePermission('business_account', 'approve')
  @Post('business-approvals/:id/approve')
  async approve(@Param('id') key: string, @Req() request: Request) {
    const { id } = await this.approvals.get('business_verification', idParam.parse(key));
    await this.approvals.approve(authOf(request), id, request.correlationId);
    return reply(request, idOutput, { id });
  }

  @RequirePermission('business_account', 'approve')
  @Post('business-approvals/:id/execute')
  async execute(@Param('id') key: string, @Req() request: Request) {
    const { id, payload } = await this.approvals.get('business_verification', idParam.parse(key));
    const stored = contract.approvalPayload.parse(payload);
    const actor = authOf(request);
    await this.approvals.execute(
      actor,
      id,
      { kind: 'business_verification', payload: payload as Record<string, unknown> },
      `business:${id}`,
      request.correlationId,
      (tx) =>
        this.business.approve(tx, stored, {
          approvalId: id,
          actorId: actor.userId,
          correlationId: request.correlationId,
        }),
    );
    return reply(request, idOutput, { id });
  }
}
