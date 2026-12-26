// Images publiques du catalogue. Elles vivent dans leur propre dossier : la route de
// lecture ne peut atteindre aucun justificatif ni document privé.
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Post,
  Req,
  Res,
  StreamableFile,
  UseInterceptors,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import sharp from 'sharp';
import { z } from 'zod';
import { writeAudit } from '../../common/audit.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import { reply } from '../../common/http.js';
import { RATE_LIMITS, rateLimit } from '../../common/rate-limit.js';
import { authOf } from '../auth/auth.controller.js';
import { Access } from '../auth/auth.guard.js';
import { detectType } from '../business/files.js';
import { throttle } from '../catalog/catalog.controller.js';
import { UploadBody } from '../business/upload-body.js';
import { RequirePermission } from '../rbac/rbac.guard.js';

const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' } as const;
/** 40 mégapixels : au-delà, l'image décompressée épuiserait la mémoire. */
const MAX_PIXELS = 40_000_000;

/** Réencodage complet : aucune métadonnée (EXIF, position GPS) ne survit. */
const clean = (content: Buffer, format: (typeof TYPES)[keyof typeof TYPES]) =>
  // TypeScript 5.6 ne lit pas `Buffer<ArrayBuffer>` des types de sharp : précisé ici.
  (
    sharp(content, { limitInputPixels: MAX_PIXELS, failOn: 'error' })
      .autoOrient()
      .toFormat(format === 'jpg' ? 'jpeg' : format, { quality: 90 })
      .toBuffer() as Promise<Buffer>
  ).catch(() => {
    throw new ApiError('validation_failed');
  });

const NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;

@Controller('v1')
export class MediaController {
  constructor(@Inject(DEPS) private readonly deps: AppDeps) {}

  /**
   * shortcut: disque local, comme les documents ; la production attend un stockage
   * objet et son CDN.
   */
  private folder(): string {
    const { appEnv, documentsDir } = this.deps.config;
    if (appEnv !== 'local' && appEnv !== 'test') throw new ApiError('upstream_unavailable');
    return join(documentsDir, 'public-media');
  }

  /** Corps brut : l'image elle-même. Le type vient du contenu, jamais de l'en-tête. */
  @RequirePermission('product', 'update')
  @Post('admin/media')
  @UseInterceptors(UploadBody)
  async upload(@Body() body: unknown, @Req() request: Request) {
    const type = Buffer.isBuffer(body) ? detectType(body) : null;
    if (type === null || type === 'application/pdf') throw new ApiError('validation_failed');
    await rateLimit(this.deps.redis, `media:${authOf(request).userId}`, RATE_LIMITS.media);
    const image = await clean(body as Buffer, TYPES[type]);
    const name = `${randomUUID()}.${TYPES[type]}`;
    const folder = this.folder();
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, name), image, { flag: 'wx' });
    await writeAudit(this.deps.db, {
      action: 'media.uploaded',
      objectType: 'media',
      objectId: name,
      actorId: authOf(request).userId,
      correlationId: request.correlationId,
    });
    return reply(request, z.strictObject({ storageKey: z.string() }), {
      storageKey: `media/${name}`,
    });
  }

  @Access('public')
  @Get('media/:name')
  async read(
    @Param('name') name: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    await throttle(this.deps, request);
    const extension = NAME.exec(name)?.[1];
    if (!extension) throw new ApiError('not_found');
    const content = await readFile(join(this.folder(), name)).catch(() => {
      throw new ApiError('not_found');
    });
    // Nom tiré au sort et jamais réécrit : la réponse peut rester en cache.
    response.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    return new StreamableFile(content, {
      type: extension === 'jpg' ? 'image/jpeg' : `image/${extension}`,
    });
  }
}
