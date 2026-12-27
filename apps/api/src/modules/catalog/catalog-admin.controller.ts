import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import type { Transaction } from '@fanours/db';
import type { Request } from 'express';
import { z } from 'zod';
import { adminWrite } from '../../common/admin-write.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { clientOf, reply } from '../../common/http.js';
import { authOf } from '../auth/auth.controller.js';
import { RequirePermission } from '../rbac/rbac.guard.js';
import { RbacService } from '../rbac/rbac.service.js';
import { CatalogService } from './catalog.service.js';
import * as contract from './contracts.js';
import {
  assertFreeNewVariant,
  assertFreeProductChange,
  assertFreeVariantChange,
} from './sensitive-changes.js';

const id = (value: string) => contract.idParam.parse(value);

/** Catégories, produits et carrousel : les trois relèvent de la ressource `product`. */
@Controller('v1/admin')
export class CatalogAdminController {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(CatalogService) private readonly catalog: CatalogService,
    @Inject(RbacService) private readonly rbac: RbacService,
  ) {}

  /**
   * `product:update` suffit pour la vitrine, pas pour ce qui change la vente ou la
   * douane : minimum et canaux relèvent des prix, le code HS de la conformité.
   */
  private async assertSensitiveFields(request: Request, input: object) {
    const check = (resource: 'price_tier' | 'customs_document') =>
      this.rbac.assertStaff(
        authOf(request),
        { resource, action: 'update' },
        clientOf(request, this.deps.config.logHashKey),
      );
    if (['moq', 'orderMultiple', 'salesModes'].some((field) => field in input)) {
      await check('price_tier');
    }
    if ('hsCode' in input) {
      // Qui crée des produits saisit aussi leur code HS.
      const held = await this.rbac.permissionsOf(authOf(request));
      if (!held.has('product:create')) await check('customs_document');
    }
  }

  private async write(
    request: Request,
    action: string,
    objectType: string,
    metadata: unknown,
    effect: (tx: Transaction) => Promise<{ id: string }>,
  ) {
    const result = await adminWrite(
      this.deps,
      request,
      { action, objectType, metadata: { input: metadata } },
      effect,
    );
    return reply(request, contract.idOutput, { id: result.id });
  }

  @RequirePermission('product', 'read')
  @Get('categories')
  async categories(@Req() request: Request) {
    return reply(request, z.unknown(), await this.catalog.adminCategories());
  }

  @RequirePermission('product', 'create')
  @Post('categories')
  createCategory(@Body() body: unknown, @Req() request: Request) {
    const input = contract.categoryCreate.parse(body);
    return this.write(request, 'category.created', 'category', input, (tx) =>
      this.catalog.saveCategory(tx, null, input),
    );
  }

  @RequirePermission('product', 'update')
  @Patch('categories/:id')
  updateCategory(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const categoryId = id(key);
    const input = contract.categoryUpdate.parse(body);
    return this.write(request, 'category.updated', 'category', input, (tx) =>
      this.catalog.saveCategory(tx, categoryId, input),
    );
  }

  @RequirePermission('product', 'delete')
  @Delete('categories/:id')
  deleteCategory(@Param('id') key: string, @Req() request: Request) {
    const categoryId = id(key);
    return this.write(request, 'category.deleted', 'category', null, (tx) =>
      this.catalog.deleteCategory(tx, categoryId),
    );
  }

  @RequirePermission('product', 'read')
  @Get('products')
  async products(@Query() query: unknown, @Req() request: Request) {
    const filter = contract.adminListQuery.parse(query);
    return reply(request, z.unknown(), await this.catalog.adminProducts(filter));
  }

  @RequirePermission('product', 'read')
  @Get('products/:id')
  async product(@Param('id') key: string, @Req() request: Request) {
    return reply(request, z.unknown(), await this.catalog.adminProduct(id(key)));
  }

  @RequirePermission('product', 'create')
  @Post('products')
  createProduct(@Body() body: unknown, @Req() request: Request) {
    const input = contract.productCreate.parse(body);
    return this.write(request, 'product.created', 'product', input, (tx) =>
      this.catalog.createProduct(tx, input),
    );
  }

  @RequirePermission('product', 'update')
  @Patch('products/:id')
  async updateProduct(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const productId = id(key);
    const input = contract.productUpdate.parse(body);
    await this.assertSensitiveFields(request, input);
    return this.write(request, 'product.updated', 'product', input, async (tx) => {
      await assertFreeProductChange(tx, productId, input);
      return this.catalog.updateProduct(tx, productId, input);
    });
  }

  @RequirePermission('product', 'update')
  @Post('products/:id/status')
  setStatus(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const productId = id(key);
    const { status } = contract.statusInput.parse(body);
    return this.write(request, 'product.status_changed', 'product', { status }, (tx) =>
      this.catalog.setStatus(tx, productId, status, request.correlationId),
    );
  }

  @RequirePermission('product', 'update')
  @Put('products/:id/translations/:locale')
  translate(
    @Param('id') key: string,
    @Param('locale') lang: string,
    @Body() body: unknown,
    @Req() request: Request,
  ) {
    const productId = id(key);
    const locale = contract.locale.parse(lang);
    const input = contract.productTranslationInput.parse(body);
    return this.write(request, 'product.translated', 'product', { locale }, (tx) =>
      this.catalog.saveTranslation(tx, productId, locale, input),
    );
  }

  @RequirePermission('product', 'create')
  @Post('products/:id/variants')
  createVariant(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const productId = id(key);
    const input = contract.variantCreate.parse(body);
    return this.write(request, 'variant.created', 'product_variant', input, async (tx) => {
      await assertFreeNewVariant(tx, productId, input);
      return this.catalog.createVariant(tx, productId, input);
    });
  }

  @RequirePermission('product', 'update')
  @Patch('products/:id/variants/:variantId')
  async updateVariant(
    @Param('id') key: string,
    @Param('variantId') variantKey: string,
    @Body() body: unknown,
    @Req() request: Request,
  ) {
    const productId = id(key);
    const variantId = id(variantKey);
    const input = contract.variantUpdate.parse(body);
    await this.assertSensitiveFields(request, input);
    return this.write(request, 'variant.updated', 'product_variant', input, async (tx) => {
      await assertFreeVariantChange(tx, productId, variantId, input);
      return this.catalog.updateVariant(tx, productId, variantId, input);
    });
  }

  @RequirePermission('product', 'update')
  @Post('products/:id/media')
  addMedia(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const productId = id(key);
    const input = contract.mediaCreate.parse(body);
    return this.write(request, 'media.added', 'product_media', input, (tx) =>
      this.catalog.addMedia(tx, productId, input),
    );
  }

  @RequirePermission('product', 'update')
  @Delete('products/:id/media/:mediaId')
  removeMedia(
    @Param('id') key: string,
    @Param('mediaId') mediaKey: string,
    @Req() request: Request,
  ) {
    const productId = id(key);
    const mediaId = id(mediaKey);
    return this.write(request, 'media.removed', 'product_media', null, (tx) =>
      this.catalog.removeMedia(tx, productId, mediaId),
    );
  }

  @RequirePermission('product', 'read')
  @Get('slides')
  async slides(@Req() request: Request) {
    return reply(request, z.unknown(), await this.catalog.adminSlides());
  }

  @RequirePermission('product', 'update')
  @Post('slides')
  createSlide(@Body() body: unknown, @Req() request: Request) {
    const input = contract.slideCreate.parse(body);
    return this.write(request, 'slide.created', 'home_slide', input, (tx) =>
      this.catalog.saveSlide(tx, null, input),
    );
  }

  @RequirePermission('product', 'update')
  @Patch('slides/:id')
  updateSlide(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const slideId = id(key);
    const input = contract.slideUpdate.parse(body);
    return this.write(request, 'slide.updated', 'home_slide', input, (tx) =>
      this.catalog.saveSlide(tx, slideId, input),
    );
  }

  @RequirePermission('product', 'update')
  @Delete('slides/:id')
  deleteSlide(@Param('id') key: string, @Req() request: Request) {
    const slideId = id(key);
    return this.write(request, 'slide.deleted', 'home_slide', null, (tx) =>
      this.catalog.deleteSlide(tx, slideId),
    );
  }
}
