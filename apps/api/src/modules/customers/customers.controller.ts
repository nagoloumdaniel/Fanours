// Clients : recherche, fiche, et fermeture des sessions. Aucun mot de passe n'est touché.
import { Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { and, desc, eq, isNull, like, notExists, or, sql } from 'drizzle-orm';
import {
  authToken,
  businessAccount,
  businessDocument,
  customerPriceRule,
  orders,
  payment,
  product,
  productVariant,
  user,
  userRole,
} from '@fanours/db';
import { hasRecentMfa } from '@fanours/domain';
import type { Request } from 'express';
import { z } from 'zod';
import { adminWrite } from '../../common/admin-write.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import { reply } from '../../common/http.js';
import { text } from '../../common/input.js';
import { authOf } from '../auth/auth.controller.js';
import { revokeSessions } from '../auth/sessions.js';
import { idOutput, idParam } from '../catalog/contracts.js';
import { RequirePermission } from '../rbac/rbac.guard.js';
import { RbacService } from '../rbac/rbac.service.js';

const PAGE = 25;
/** Ces rôles traitent les demandes des clients : ils voient l'adresse entière. */
const SEES_CONTACT = ['super_admin', 'order_manager', 'support_agent'];

const listQuery = z.strictObject({
  q: text().max(120).optional(),
  segment: z.enum(['b2c', 'b2b']).optional(),
  status: z.enum(['pending', 'approved', 'rejected', 'suspended']).optional(),
  country: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

const masked = (email: string) => `${email.slice(0, 1)}***${email.slice(email.indexOf('@'))}`;

/** Un compte d'équipe n'est pas un client : il n'apparaît pas ici. */
const isCustomer = (db: AppDeps['db']) =>
  and(
    notExists(
      db
        .select({ one: sql`1` })
        .from(userRole)
        .where(eq(userRole.userId, user.id)),
    ),
    isNull(user.deletedAt),
  );

@Controller('v1/admin/customers')
export class CustomersController {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(RbacService) private readonly rbac: RbacService,
  ) {}

  @RequirePermission('business_account', 'read')
  @Get()
  async list(@Query() query: unknown, @Req() request: Request) {
    const { q, segment, status, country, page } = listQuery.parse(query);
    const { db } = this.deps;
    const contact = authOf(request).roles.some((role) => SEES_CONTACT.includes(role));
    const start = q ? `${q.toLowerCase().replace(/[\\%_]/g, '\\$&')}%` : undefined;
    const rows = await db
      .select({
        id: user.id,
        email: user.email,
        createdAt: user.createdAt,
        company: businessAccount.legalName,
        country: businessAccount.country,
        businessStatus: businessAccount.status,
      })
      .from(user)
      .leftJoin(businessAccount, eq(businessAccount.userId, user.id))
      .where(
        and(
          isCustomer(db),
          start
            ? or(
                // Adresse masquée : un préfixe la reconstruirait lettre par lettre.
                contact
                  ? like(user.emailNormalized, start)
                  : eq(user.emailNormalized, q!.toLowerCase()),
                sql`lower(${businessAccount.legalName}) LIKE ${start}`,
                sql`${user.id}::text = ${q!.toLowerCase()}`,
              )
            : undefined,
          segment === 'b2b' ? sql`${businessAccount.id} IS NOT NULL` : undefined,
          segment === 'b2c' ? isNull(businessAccount.id) : undefined,
          status ? eq(businessAccount.status, status) : undefined,
          country ? eq(businessAccount.country, country) : undefined,
        ),
      )
      .orderBy(desc(user.createdAt), user.id)
      .limit(PAGE + 1)
      .offset((page - 1) * PAGE);
    return reply(request, z.unknown(), {
      customers: rows.slice(0, PAGE).map((row) => ({
        ...row,
        email: contact ? row.email : masked(row.email),
      })),
      hasMore: rows.length > PAGE,
    });
  }

  /** Une variante à partir de son SKU, pour demander un tarif négocié. */
  @RequirePermission('price_tier', 'read')
  @Get('variant')
  async variant(@Query() query: unknown, @Req() request: Request) {
    const { sku } = z.strictObject({ sku: text().min(1).max(64) }).parse(query);
    const [found] = await this.deps.db
      .select({ variantId: productVariant.id, productId: product.id })
      .from(productVariant)
      .innerJoin(product, eq(product.id, productVariant.productId))
      .where(eq(productVariant.sku, sku));
    if (!found) throw new ApiError('not_found');
    return reply(request, z.unknown(), found);
  }

  /** Chaque bloc n'est rempli que si le rôle en a le droit : `null` sinon. */
  @RequirePermission('business_account', 'read')
  @Get(':id')
  async detail(@Param('id') key: string, @Req() request: Request) {
    const id = idParam.parse(key);
    const { db } = this.deps;
    const actor = authOf(request);
    const rights = await this.rbac.permissionsOf(actor);
    const [found] = await db
      .select({
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        locale: user.locale,
        status: user.status,
        createdAt: user.createdAt,
      })
      .from(user)
      .where(and(eq(user.id, id), isCustomer(db)));
    if (!found) throw new ApiError('not_found');
    const [business] = await db
      .select()
      .from(businessAccount)
      .where(eq(businessAccount.userId, id));
    const contact = actor.roles.some((role) => SEES_CONTACT.includes(role));
    const sees = (permission: string) => rights.has(permission);
    const bought = sees('order:read')
      ? await db
          .select({
            id: orders.id,
            number: orders.number,
            status: orders.status,
            currency: orders.currency,
            total: sql<string>`minor_units(${orders.totalAmount}, ${orders.currency}::text)::bigint`,
            createdAt: orders.createdAt,
          })
          .from(orders)
          .where(eq(orders.userId, id))
          .orderBy(desc(orders.createdAt))
          .limit(50)
      : null;
    const paid =
      sees('export_financial:read') || sees('refund:read')
        ? await db
            .select({
              id: payment.id,
              orderNumber: orders.number,
              status: payment.status,
              currency: payment.currency,
              amount: sql<string>`minor_units(${payment.amount}, ${payment.currency}::text)::bigint`,
              createdAt: payment.createdAt,
            })
            .from(payment)
            .innerJoin(orders, eq(orders.id, payment.orderId))
            .where(eq(orders.userId, id))
            .orderBy(desc(payment.createdAt))
            .limit(50)
        : null;
    // Métadonnées seules : le fichier s'ouvre par la fiche du compte professionnel.
    // Les noms de justificatifs sont aussi sensibles que les fichiers.
    const documentsLocked = sees('business_document:read') && !hasRecentMfa(actor.mfaVerifiedAt);
    const documents =
      business && sees('business_document:read') && !documentsLocked
        ? await db
            .select({
              id: businessDocument.id,
              kind: businessDocument.kind,
              fileName: businessDocument.fileName,
              uploadedAt: businessDocument.uploadedAt,
            })
            .from(businessDocument)
            .where(eq(businessDocument.businessAccountId, business.id))
        : null;
    const prices = sees('price_tier:read')
      ? await db
          .select({
            id: customerPriceRule.id,
            sku: productVariant.sku,
            currency: customerPriceRule.currency,
            minQty: customerPriceRule.minQty,
            unitAmount: sql<
              string | null
            >`minor_units(${customerPriceRule.unitPrice}, ${customerPriceRule.currency}::text)::bigint`,
            discountBps: customerPriceRule.discountBps,
            validTo: customerPriceRule.validTo,
          })
          .from(customerPriceRule)
          .leftJoin(productVariant, eq(productVariant.id, customerPriceRule.variantId))
          .where(
            and(
              eq(customerPriceRule.customerId, id),
              sql`(${customerPriceRule.validTo} IS NULL OR ${customerPriceRule.validTo} > now())`,
            ),
          )
      : null;
    return reply(request, z.unknown(), {
      customer: { ...found, email: contact ? found.email : masked(found.email) },
      business: business
        ? {
            id: business.id,
            legalName: business.legalName,
            country: business.country,
            status: business.status,
          }
        : null,
      orders: bought?.map((row) => ({ ...row, total: Number(row.total) })) ?? null,
      payments: paid?.map((row) => ({ ...row, amount: Number(row.amount) })) ?? null,
      documents,
      documentsLocked: !!business && documentsLocked,
      prices:
        prices?.map((row) => ({
          ...row,
          unitAmount: row.unitAmount === null ? null : Number(row.unitAmount),
        })) ?? null,
    });
  }

  /** Compte compromis : sessions et liens en cours coupés. Super administration seule. */
  @RequirePermission('admin_role', 'update')
  @Post(':id/security-reset')
  @HttpCode(200)
  async reset(@Param('id') key: string, @Req() request: Request) {
    const id = idParam.parse(key);
    const done = await adminWrite(
      this.deps,
      request,
      { action: 'customer.security_reset', objectType: 'user' },
      async (tx) => {
        const [found] = await tx
          .select({ id: user.id })
          .from(user)
          .where(and(eq(user.id, id), isCustomer(this.deps.db)));
        if (!found) throw new ApiError('not_found');
        await revokeSessions(tx, id, 'security_reset');
        await tx
          .update(authToken)
          .set({ consumedAt: sql`now()` })
          .where(and(eq(authToken.userId, id), isNull(authToken.consumedAt)));
        return found;
      },
    );
    return reply(request, idOutput, done);
  }
}
