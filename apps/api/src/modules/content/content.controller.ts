// Pages éditoriales et redirections. Le texte reste du texte : aucun HTML stocké ni rendu.
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseInterceptors,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { contentPage, contentPageTranslation, redirectRule, type Transaction } from '@fanours/db';
import { isRedirectSource, SITE_PATH, SLUG_PATTERN } from '@fanours/domain';
import { LOCALES, SUPPORTED_LOCALES } from '@fanours/i18n';
import type { Request } from 'express';
import { z } from 'zod';
import { adminWrite } from '../../common/admin-write.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import { reply } from '../../common/http.js';
import { text } from '../../common/input.js';
import { authOf } from '../auth/auth.controller.js';
import { Access } from '../auth/auth.guard.js';
import { throttle } from '../catalog/catalog.controller.js';
import { idOutput, idParam, localeQuery } from '../catalog/contracts.js';
import { RequirePermission } from '../rbac/rbac.guard.js';
import { PageBodyInterceptor } from './page-body.js';

const MAX_PAGES = 200;
const MAX_REDIRECTS = 500;

const slug = z.string().max(80).regex(SLUG_PATTERN);
const locale = z.enum(SUPPORTED_LOCALES);
const optional = (max: number) => text().trim().max(max).nullable();
const translation = z.strictObject({
  locale,
  title: text().trim().min(1).max(150),
  body: text().trim().min(1).max(10_000),
  metaTitle: optional(70),
  metaDescription: optional(180),
});
const createInput = z.strictObject({ slug });
const saveInput = z.strictObject({
  indexable: z.boolean(),
  translations: z
    .array(translation)
    .min(1)
    .max(SUPPORTED_LOCALES.length)
    .refine((rows) => new Set(rows.map((row) => row.locale)).size === rows.length),
});
const redirectInput = z
  .strictObject({
    from: z.string().max(200).refine(isRedirectSource),
    to: z.string().max(200).regex(SITE_PATH),
  })
  .refine(({ from, to }) => from !== to);

const row = z.strictObject({
  id: z.uuid(),
  slug,
  status: z.enum(['draft', 'published']),
  indexable: z.boolean(),
  updatedAt: z.iso.datetime(),
});
const detail = row.extend({ translations: z.array(translation) });
const redirect = z.strictObject({ from: z.string(), to: z.string() });

const view = (page: typeof contentPage.$inferSelect) => ({
  id: page.id,
  slug: page.slug,
  status: page.status as 'draft' | 'published',
  indexable: page.indexable,
  updatedAt: page.updatedAt.toISOString(),
});

/** Une écriture de redirection à la fois : deux créations croisées feraient une boucle. */
const lockRedirects = (tx: Transaction) =>
  tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('redirect_rule'))`);

const pathOf = (language: (typeof SUPPORTED_LOCALES)[number], name: string) =>
  `/${LOCALES[language].route}/pages/${name}`;

/** Lecture publique : seules les pages publiées existent. */
@Access('public')
@Controller('v1/content')
export class ContentController {
  constructor(@Inject(DEPS) private readonly deps: AppDeps) {}

  @Get('pages')
  async pages(@Query() query: unknown, @Req() request: Request) {
    await throttle(this.deps, request);
    const { locale: language } = localeQuery.parse(query);
    const rows = await this.deps.db
      .select({ slug: contentPage.slug, title: contentPageTranslation.title })
      .from(contentPage)
      .innerJoin(
        contentPageTranslation,
        and(
          eq(contentPageTranslation.pageId, contentPage.id),
          eq(contentPageTranslation.locale, language),
        ),
      )
      .where(and(eq(contentPage.status, 'published'), eq(contentPage.indexable, true)))
      .orderBy(asc(contentPage.slug))
      .limit(MAX_PAGES);
    return reply(
      request,
      z.strictObject({ pages: z.array(z.strictObject({ slug, title: z.string() })) }),
      { pages: rows },
    );
  }

  @Get('pages/:slug')
  async page(@Param('slug') name: string, @Query() query: unknown, @Req() request: Request) {
    await throttle(this.deps, request);
    const { locale: language } = localeQuery.parse(query);
    const [found] = await this.deps.db
      .select()
      .from(contentPage)
      .innerJoin(
        contentPageTranslation,
        and(
          eq(contentPageTranslation.pageId, contentPage.id),
          eq(contentPageTranslation.locale, language),
        ),
      )
      .where(and(eq(contentPage.slug, slug.parse(name)), eq(contentPage.status, 'published')));
    if (!found) throw new ApiError('not_found');
    const { title, body, metaTitle, metaDescription } = found.content_page_translation;
    return reply(
      request,
      z.strictObject({
        title: z.string(),
        body: z.string(),
        metaTitle: z.string().nullable(),
        metaDescription: z.string().nullable(),
        indexable: z.boolean(),
        updatedAt: z.iso.datetime(),
      }),
      {
        title,
        body,
        metaTitle,
        metaDescription,
        indexable: found.content_page.indexable,
        updatedAt: found.content_page.updatedAt.toISOString(),
      },
    );
  }

  @Get('redirects')
  async redirects(@Req() request: Request) {
    await throttle(this.deps, request);
    const rows = await this.deps.db
      .select({ from: redirectRule.fromPath, to: redirectRule.toPath })
      .from(redirectRule)
      .limit(MAX_REDIRECTS);
    return reply(request, z.strictObject({ redirects: z.array(redirect) }), { redirects: rows });
  }
}

@Controller('v1/admin/content')
export class ContentAdminController {
  constructor(@Inject(DEPS) private readonly deps: AppDeps) {}

  @RequirePermission('content_page', 'read')
  @Get('pages')
  async list(@Req() request: Request) {
    const rows = await this.deps.db
      .select()
      .from(contentPage)
      .orderBy(desc(contentPage.updatedAt))
      .limit(MAX_PAGES);
    return reply(request, z.strictObject({ pages: z.array(row) }), { pages: rows.map(view) });
  }

  @RequirePermission('content_page', 'read')
  @Get('pages/:id')
  async get(@Param('id') key: string, @Req() request: Request) {
    const id = idParam.parse(key);
    const [page] = await this.deps.db.select().from(contentPage).where(eq(contentPage.id, id));
    if (!page) throw new ApiError('not_found');
    const translations = await this.deps.db
      .select()
      .from(contentPageTranslation)
      .where(eq(contentPageTranslation.pageId, id));
    return reply(request, detail, {
      ...view(page),
      translations: translations.map((entry) => ({
        locale: entry.locale as 'fr-FR',
        title: entry.title,
        body: entry.body,
        metaTitle: entry.metaTitle,
        metaDescription: entry.metaDescription,
      })),
    });
  }

  @RequirePermission('content_page', 'create')
  @Post('pages')
  async create(@Body() body: unknown, @Req() request: Request) {
    const input = createInput.parse(body);
    const made = await adminWrite(
      this.deps,
      request,
      { action: 'content.created', objectType: 'content_page' },
      async (tx) => {
        if ((await tx.$count(contentPage)) >= MAX_PAGES) throw new ApiError('conflict');
        const [created] = await tx
          .insert(contentPage)
          .values({ slug: input.slug, createdBy: authOf(request).userId })
          .returning({ id: contentPage.id });
        return created!;
      },
    );
    return reply(request, idOutput, made);
  }

  @RequirePermission('content_page', 'update')
  @UseInterceptors(PageBodyInterceptor)
  @Put('pages/:id')
  async save(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const id = idParam.parse(key);
    const input = saveInput.parse(body);
    const done = await adminWrite(
      this.deps,
      request,
      { action: 'content.saved', objectType: 'content_page' },
      async (tx) => {
        await this.touch(tx, id, { indexable: input.indexable });
        for (const entry of input.translations) {
          await tx
            .insert(contentPageTranslation)
            .values({ pageId: id, ...entry })
            .onConflictDoUpdate({
              target: [contentPageTranslation.pageId, contentPageTranslation.locale],
              set: entry,
            });
        }
        return { id };
      },
    );
    return reply(request, idOutput, done);
  }

  @RequirePermission('content_page', 'update')
  @Post('pages/:id/publish')
  @HttpCode(200)
  publish(@Param('id') key: string, @Req() request: Request) {
    return this.setStatus(key, 'published', request);
  }

  @RequirePermission('content_page', 'update')
  @Post('pages/:id/unpublish')
  @HttpCode(200)
  unpublish(@Param('id') key: string, @Req() request: Request) {
    return this.setStatus(key, 'draft', request);
  }

  /** Une redirection par langue, et les anciennes suivent : jamais de chaîne. */
  @RequirePermission('content_page', 'update')
  @Post('pages/:id/slug')
  @HttpCode(200)
  async rename(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const id = idParam.parse(key);
    const next = createInput.parse(body).slug;
    const done = await adminWrite(
      this.deps,
      request,
      { action: 'content.slug_changed', objectType: 'content_page' },
      async (tx) => {
        const [page] = await tx
          .select()
          .from(contentPage)
          .where(eq(contentPage.id, id))
          .for('update');
        if (!page) throw new ApiError('not_found');
        if (page.slug === next) return { id };
        await lockRedirects(tx);
        await this.touch(tx, id, { slug: next });
        for (const language of SUPPORTED_LOCALES) {
          const from = pathOf(language, page.slug);
          const to = pathOf(language, next);
          await tx.delete(redirectRule).where(eq(redirectRule.fromPath, to));
          await tx.update(redirectRule).set({ toPath: to }).where(eq(redirectRule.toPath, from));
          // Jamais publiée : aucune adresse à préserver.
          if (page.publishedAt === null) continue;
          await tx
            .insert(redirectRule)
            .values({ fromPath: from, toPath: to, createdBy: authOf(request).userId });
        }
        return { id };
      },
    );
    return reply(request, idOutput, done);
  }

  @RequirePermission('content_page', 'read')
  @Get('redirects')
  async redirects(@Req() request: Request) {
    const rows = await this.deps.db
      .select()
      .from(redirectRule)
      .orderBy(desc(redirectRule.createdAt))
      .limit(MAX_REDIRECTS);
    return reply(
      request,
      z.strictObject({ redirects: z.array(redirect.extend({ id: z.uuid() })) }),
      {
        redirects: rows.map((entry) => ({
          id: entry.id,
          from: entry.fromPath,
          to: entry.toPath,
        })),
      },
    );
  }

  @RequirePermission('content_page', 'create')
  @Post('redirects')
  async redirect(@Body() body: unknown, @Req() request: Request) {
    const { from, to } = redirectInput.parse(body);
    const made = await adminWrite(
      this.deps,
      request,
      { action: 'redirect.created', objectType: 'redirect_rule', metadata: { from, to } },
      async (tx) => {
        await lockRedirects(tx);
        if ((await tx.$count(redirectRule)) >= MAX_REDIRECTS) throw new ApiError('conflict');
        const [chained] = await tx
          .select({ id: redirectRule.id })
          .from(redirectRule)
          .where(or(eq(redirectRule.fromPath, to), inArray(redirectRule.toPath, [from])));
        if (chained) throw new ApiError('conflict');
        const [created] = await tx
          .insert(redirectRule)
          .values({ fromPath: from, toPath: to, createdBy: authOf(request).userId })
          .returning({ id: redirectRule.id });
        return created!;
      },
    );
    return reply(request, idOutput, made);
  }

  @RequirePermission('content_page', 'delete')
  @Delete('redirects/:id')
  async remove(@Param('id') key: string, @Req() request: Request) {
    const id = idParam.parse(key);
    const done = await adminWrite(
      this.deps,
      request,
      { action: 'redirect.deleted', objectType: 'redirect_rule' },
      async (tx) => {
        const [gone] = await tx
          .delete(redirectRule)
          .where(eq(redirectRule.id, id))
          .returning({ id: redirectRule.id });
        if (!gone) throw new ApiError('not_found');
        return gone;
      },
    );
    return reply(request, idOutput, done);
  }

  private async setStatus(key: string, status: 'draft' | 'published', request: Request) {
    const id = idParam.parse(key);
    const done = await adminWrite(
      this.deps,
      request,
      { action: `content.${status}`, objectType: 'content_page' },
      async (tx) => {
        if (status === 'published') {
          const translated = await tx.$count(
            contentPageTranslation,
            eq(contentPageTranslation.pageId, id),
          );
          if (translated < SUPPORTED_LOCALES.length) throw new ApiError('conflict');
        }
        await this.touch(tx, id, {
          status,
          ...(status === 'published' ? { publishedAt: new Date() } : {}),
        });
        return { id };
      },
    );
    return reply(request, idOutput, done);
  }

  private async touch(
    tx: Transaction,
    id: string,
    values: Partial<typeof contentPage.$inferInsert>,
  ): Promise<void> {
    const changed = await tx
      .update(contentPage)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(contentPage.id, id))
      .returning({ id: contentPage.id });
    if (changed.length === 0) throw new ApiError('not_found');
  }
}
