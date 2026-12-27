import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Post,
  Req,
  UseInterceptors,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { raw, type Request, type Response } from 'express';
import { z } from 'zod';
import { adminWrite } from '../../common/admin-write.js';
import { screenUpload } from '../../common/antivirus.js';
import { writeAudit } from '../../common/audit.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import { reply } from '../../common/http.js';
import { authOf } from '../auth/auth.controller.js';
import { RequirePermission } from '../rbac/rbac.guard.js';
import { CatalogCsvService } from './catalog-csv.service.js';

const parse = raw({ limit: '512kb', type: ['text/csv'] });

/** Lu après les gardes : un anonyme ne fait rien mettre en mémoire. */
@Injectable()
class CsvBody implements NestInterceptor {
  async intercept(context: ExecutionContext, next: CallHandler) {
    const http = context.switchToHttp();
    await new Promise<void>((resolve, reject) => {
      parse(http.getRequest<Request>(), http.getResponse<Response>(), (error?: unknown) => {
        if (error instanceof Error) reject(error);
        else resolve();
      });
    });
    return next.handle();
  }
}

const preview = z.strictObject({
  rows: z.array(
    z.strictObject({
      line: z.number().int(),
      sku: z.string(),
      name: z.string(),
      status: z.enum(['new', 'existing', 'invalid']),
      issues: z.array(z.string()),
    }),
  ),
});

@Controller('v1/admin/catalog')
export class CatalogCsvController {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(CatalogCsvService) private readonly csv: CatalogCsvService,
  ) {}

  /** Texte du fichier, après analyse. */
  private async content(body: unknown, request: Request): Promise<string> {
    if (!Buffer.isBuffer(body)) throw new ApiError('validation_failed');
    await screenUpload(this.deps, {
      content: body,
      target: 'catalog_import',
      actorId: authOf(request).userId,
      correlationId: request.correlationId,
    });
    return body.toString('utf8');
  }

  /** Contrôle sans écriture. */
  @RequirePermission('product', 'create')
  @Post('import/preview')
  @HttpCode(200)
  @UseInterceptors(CsvBody)
  async preview(@Body() body: unknown, @Req() request: Request) {
    return reply(request, preview, {
      rows: await this.csv.preview(await this.content(body, request)),
    });
  }

  @RequirePermission('product', 'create')
  @Post('import')
  @UseInterceptors(CsvBody)
  async apply(@Body() body: unknown, @Req() request: Request) {
    const text = await this.content(body, request);
    const metadata: Record<string, unknown> = {};
    const result = await adminWrite(
      this.deps,
      request,
      { action: 'catalog.imported', objectType: 'product', metadata },
      async (tx) => {
        const done = await this.csv.apply(tx, text);
        Object.assign(metadata, done);
        return { id: 'csv', ...done };
      },
    );
    return reply(request, z.strictObject({ created: z.number(), skipped: z.number() }), {
      created: result.created,
      skipped: result.skipped,
    });
  }

  @RequirePermission('product', 'export')
  @Get('export')
  async export(@Req() request: Request) {
    const file = await this.csv.export();
    await writeAudit(this.deps.db, {
      action: 'catalog.exported',
      objectType: 'product',
      objectId: 'csv',
      actorId: authOf(request).userId,
      correlationId: request.correlationId,
    });
    return reply(request, z.strictObject({ csv: z.string(), truncated: z.boolean() }), file);
  }
}
