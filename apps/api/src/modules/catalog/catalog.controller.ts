import { timingSafeEqual } from 'node:crypto';
import { Controller, Get, Inject, Param, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { clientOf, reply } from '../../common/http.js';
import { text } from '../../common/input.js';
import { rateLimit, RATE_LIMITS } from '../../common/rate-limit.js';
import { Access } from '../auth/auth.guard.js';
import { CatalogService } from './catalog.service.js';
import * as contract from './contracts.js';

const slugParam = text().min(1).max(120);

function fromWebServer(request: Request, key: string): boolean {
  const given = Buffer.from(request.header('x-web-key') ?? '');
  const expected = Buffer.from(key);
  return key !== '' && given.length === expected.length && timingSafeEqual(given, expected);
}

export async function throttle(deps: AppDeps, request: Request): Promise<void> {
  if (fromWebServer(request, deps.config.webServerKey)) {
    await rateLimit(deps.redis, 'catalog:web', RATE_LIMITS.webServer);
    return;
  }
  const { ipHash } = clientOf(request, deps.config.logHashKey);
  await rateLimit(deps.redis, `catalog:${ipHash}`, RATE_LIMITS.catalog);
}

@Access('public')
@Controller('v1')
export class CatalogController {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(CatalogService) private readonly catalog: CatalogService,
  ) {}

  @Get('categories')
  async categories(@Query() query: unknown, @Req() request: Request) {
    await throttle(this.deps, request);
    const { locale } = contract.localeQuery.parse(query);
    return reply(request, contract.categoriesOutput, {
      categories: await this.catalog.categories(locale),
    });
  }

  @Get('categories/:slug')
  async category(@Param('slug') slug: string, @Query() query: unknown, @Req() request: Request) {
    await throttle(this.deps, request);
    const { locale } = contract.localeQuery.parse(query);
    return reply(
      request,
      contract.categoryOutput,
      await this.catalog.categoryBySlug(locale, slugParam.parse(slug)),
    );
  }

  @Get('slides')
  async slides(@Query() query: unknown, @Req() request: Request) {
    await throttle(this.deps, request);
    const { locale } = contract.localeQuery.parse(query);
    return reply(request, contract.slidesOutput, { slides: await this.catalog.slides(locale) });
  }

  @Get('products/:slug')
  async product(@Param('slug') slug: string, @Query() query: unknown, @Req() request: Request) {
    await throttle(this.deps, request);
    const { locale } = contract.localeQuery.parse(query);
    const { item, translation, variants, media, slugs, related } =
      await this.catalog.publishedProduct(locale, slugParam.parse(slug));
    return reply(request, contract.productOutput, {
      id: item.id,
      sku: item.sku,
      name: translation.name,
      shortDesc: translation.shortDesc,
      description: translation.description,
      seoTitle: translation.seoTitle,
      seoDesc: translation.seoDesc,
      categoryId: item.categoryId,
      salesModes: item.salesModes as ('wholesale' | 'retail')[],
      moq: item.moq,
      orderMultiple: item.orderMultiple,
      originCountry: item.originCountry,
      grossWeightG: item.grossWeightG,
      dimensionsMm: { length: item.lengthMm, width: item.widthMm, height: item.heightMm },
      prepDelayDays: { min: item.prepDelayMinDays, max: item.prepDelayMaxDays },
      slugs: Object.fromEntries(slugs.map((row) => [row.locale, row.slug])),
      variants,
      media: media.map((row) => {
        const alt = row.alt as Partial<Record<string, string>>;
        return {
          storageKey: row.storageKey,
          variantId: row.variantId,
          mediaType: row.mediaType,
          alt: alt[locale] ?? alt['fr-FR'] ?? '',
          width: row.width,
          height: row.height,
        };
      }),
      related,
    });
  }
}
