// Espace client : vue d'ensemble, profil, changement d'e-mail, export et demande de
// suppression. Tout est filtré par le compte de la session, jamais par un identifiant reçu.
import { Body, Controller, Get, HttpCode, Inject, Patch, Post, Req, Res } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, ne, notInArray, or } from 'drizzle-orm';
import {
  address,
  authToken,
  businessAccount,
  dispute,
  disputeMessage,
  hashToken,
  invoice,
  newOpaqueToken,
  notificationPreference,
  orderLine,
  orders,
  payment,
  quoteRequest,
  user,
} from '@fanours/db';
import { SUPPORTED_LOCALES } from '@fanours/i18n';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { writeAudit } from '../../common/audit.js';
import { safeEqual } from '../../common/crypto.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import { clientOf, reply } from '../../common/http.js';
import { text } from '../../common/input.js';
import { composeMail, type MailKind } from '../../common/mailer.js';
import { RATE_LIMITS, rateLimit } from '../../common/rate-limit.js';
import { authOf } from '../auth/auth.controller.js';
import { AuthService } from '../auth/auth.service.js';
import { clearSessionCookie } from '../auth/cookie.js';
import { revokeSessions } from '../auth/sessions.js';

const CHANGE_SECONDS = 60 * 60;
const DONE_ORDERS = ['draft', 'cancelled', 'delivered', 'completed', 'refunded'];
const OPEN_QUOTES = ['submitted', 'sent', 'negotiating'];

const password = text().min(1).max(200);
const profileInput = z.strictObject({
  displayName: text().trim().min(1).max(120).nullable(),
  locale: z.enum(SUPPORTED_LOCALES),
});
const emailInput = z.strictObject({
  password,
  newEmail: text().trim().toLowerCase().pipe(z.email().max(254)),
});
const confirmInput = z.strictObject({ token: text().min(20).max(100), password });
const passwordInput = z.strictObject({ password });

const overviewOutput = z.strictObject({
  openOrders: z.number().int(),
  awaitingPayment: z.number().int(),
  activeQuotes: z.number().int(),
  invoices: z.number().int(),
  deletionRequested: z.boolean(),
});
const status = <S extends string>(value: S) => z.strictObject({ status: z.literal(value) });

interface Pending {
  readonly hash: string;
  readonly email: string;
}

@Controller('v1/account')
export class AccountController {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  @Get('overview')
  async overview(@Req() request: Request) {
    const { userId } = authOf(request);
    const { db } = this.deps;
    const mine = eq(orders.userId, userId);
    const [openOrders, awaitingPayment, activeQuotes, invoices, deletion] = await Promise.all([
      db.$count(orders, and(mine, notInArray(orders.status, DONE_ORDERS))),
      db.$count(orders, and(mine, inArray(orders.status, ['pending_payment', 'payment_failed']))),
      db.$count(
        quoteRequest,
        and(eq(quoteRequest.userId, userId), inArray(quoteRequest.status, OPEN_QUOTES)),
      ),
      db.$count(
        invoice,
        inArray(invoice.orderId, db.select({ id: orders.id }).from(orders).where(mine)),
      ),
      db.$count(dispute, this.openDeletion(userId)),
    ]);
    return reply(request, overviewOutput, {
      openOrders,
      awaitingPayment,
      activeQuotes,
      invoices,
      deletionRequested: deletion > 0,
    });
  }

  @Patch('profile')
  async profile(@Body() body: unknown, @Req() request: Request) {
    const input = profileInput.parse(body);
    await this.deps.db
      .update(user)
      .set({ ...input, updatedAt: new Date() })
      .where(eq(user.id, authOf(request).userId));
    return reply(request, profileInput, input);
  }

  /** Réponse identique que la nouvelle adresse soit libre ou prise. */
  @Post('email')
  @HttpCode(202)
  async requestEmail(@Body() body: unknown, @Req() request: Request) {
    const input = emailInput.parse(body);
    const auth = authOf(request);
    await this.auth.assertPassword(auth.userId, input.password);
    await rateLimit(this.deps.redis, `email-change:${auth.userId}`, RATE_LIMITS.reset);
    const taken = await this.deps.db.$count(
      user,
      and(eq(user.emailNormalized, input.newEmail), isNull(user.deletedAt)),
    );
    if (taken === 0) {
      const token = newOpaqueToken();
      // Un seul lien valide par compte : le dernier demandé remplace les précédents.
      const pending: Pending = { hash: hashToken(token), email: input.newEmail };
      await this.deps.redis.set(
        this.changeKey(auth.userId),
        JSON.stringify(pending),
        'EX',
        CHANGE_SECONDS,
      );
      this.send('email_change', input.newEmail, auth.locale, { token });
    }
    return reply(request, status('sent'), { status: 'sent' });
  }

  /** Le lien prouve la nouvelle adresse, le mot de passe prouve le titulaire. */
  @Post('email/confirm')
  @HttpCode(200)
  async confirmEmail(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const input = confirmInput.parse(body);
    const auth = authOf(request);
    await this.auth.assertPassword(auth.userId, input.password);
    const stored = await this.deps.redis.get(this.changeKey(auth.userId));
    const pending = stored ? (JSON.parse(stored) as Pending) : null;
    if (!pending || !safeEqual(pending.hash, hashToken(input.token))) {
      throw new ApiError('invalid_token');
    }
    const client = clientOf(request, this.deps.config.logHashKey);
    try {
      await this.deps.db.transaction(async (tx) => {
        await tx
          .update(user)
          .set({
            email: pending.email,
            emailNormalized: pending.email,
            emailVerifiedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(user.id, auth.userId));
        // Les liens envoyés à l'ancienne adresse ne valent plus.
        await tx
          .update(authToken)
          .set({ consumedAt: new Date() })
          .where(and(eq(authToken.userId, auth.userId), isNull(authToken.consumedAt)));
        await revokeSessions(tx, auth.userId, 'email_changed');
        await writeAudit(tx, {
          action: 'user.email_changed',
          objectType: 'user',
          objectId: auth.userId,
          actorId: auth.userId,
          ipHash: client.ipHash,
          correlationId: client.correlationId,
        });
      });
    } catch (error) {
      // Adresse prise entre-temps : même réponse qu'un lien périmé.
      const cause = error as { code?: string; cause?: { code?: string } };
      if ((cause.code ?? cause.cause?.code) === '23505') throw new ApiError('invalid_token');
      throw error;
    }
    await this.deps.redis.del(this.changeKey(auth.userId));
    this.send('email_changed', auth.email, auth.locale);
    clearSessionCookie(response, this.deps.config);
    return reply(request, status('changed'), { status: 'changed' });
  }

  /** Portabilité : les données du compte, sans secret ni note interne. */
  @Post('export')
  @HttpCode(200)
  async exportData(@Body() body: unknown, @Req() request: Request) {
    const auth = authOf(request);
    await this.auth.assertPassword(auth.userId, passwordInput.parse(body).password);
    const { db } = this.deps;
    const ownOrders = db
      .select({ id: orders.id })
      .from(orders)
      .where(eq(orders.userId, auth.userId));
    const tickets = or(
      eq(dispute.contactEmail, auth.email.toLowerCase()),
      eq(dispute.accountId, auth.userId),
      inArray(dispute.orderId, ownOrders),
    );
    const data = {
      profile: (
        await db
          .select({
            email: user.email,
            displayName: user.displayName,
            locale: user.locale,
            createdAt: user.createdAt,
          })
          .from(user)
          .where(eq(user.id, auth.userId))
      )[0],
      addresses: await db.select().from(address).where(eq(address.userId, auth.userId)),
      orders: await db
        .select({
          number: orders.number,
          status: orders.status,
          currency: orders.currency,
          total: orders.totalAmount,
          destinationCountry: orders.destinationCountry,
          createdAt: orders.createdAt,
          snapshot: orders.snapshot,
        })
        .from(orders)
        .where(eq(orders.userId, auth.userId)),
      orderLines: await db
        .select({
          order: orders.number,
          sku: orderLine.sku,
          quantity: orderLine.qty,
          unitPrice: orderLine.unitPrice,
          lineTotal: orderLine.lineTotal,
        })
        .from(orderLine)
        .innerJoin(orders, eq(orders.id, orderLine.orderId))
        .where(eq(orders.userId, auth.userId)),
      payments: await db
        .select({
          order: orders.number,
          method: payment.method,
          status: payment.status,
          currency: payment.currency,
          amount: payment.amount,
          paidAt: payment.paidAt,
        })
        .from(payment)
        .innerJoin(orders, eq(orders.id, payment.orderId))
        .where(eq(orders.userId, auth.userId)),
      quotes: await db
        .select({
          number: quoteRequest.number,
          status: quoteRequest.status,
          snapshot: quoteRequest.snapshot,
          createdAt: quoteRequest.createdAt,
        })
        .from(quoteRequest)
        .where(eq(quoteRequest.userId, auth.userId)),
      business: await db
        .select({
          legalName: businessAccount.legalName,
          tradeName: businessAccount.tradeName,
          country: businessAccount.country,
          address: businessAccount.address,
          taxId: businessAccount.taxId,
          phone: businessAccount.phone,
          contactRole: businessAccount.contactRole,
          status: businessAccount.status,
        })
        .from(businessAccount)
        .where(eq(businessAccount.userId, auth.userId)),
      tickets: await db
        .select({
          subject: dispute.subject,
          category: dispute.category,
          status: dispute.status,
          openedAt: dispute.createdAt,
          message: disputeMessage.body,
          sentAt: disputeMessage.createdAt,
        })
        .from(disputeMessage)
        .innerJoin(dispute, eq(dispute.id, disputeMessage.disputeId))
        .where(and(tickets, eq(disputeMessage.internal, false)))
        .orderBy(asc(disputeMessage.createdAt)),
      notificationPreferences: await db
        .select({
          type: notificationPreference.type,
          channel: notificationPreference.channel,
          enabled: notificationPreference.enabled,
        })
        .from(notificationPreference)
        .where(eq(notificationPreference.userId, auth.userId)),
    };
    await writeAudit(db, {
      action: 'user.data_exported',
      objectType: 'user',
      objectId: auth.userId,
      actorId: auth.userId,
      correlationId: clientOf(request, this.deps.config.logHashKey).correlationId,
    });
    return reply(request, z.unknown(), data);
  }

  /** La suppression reste une décision humaine : les factures ont une durée légale. */
  @Post('deletion')
  @HttpCode(202)
  async requestDeletion(@Body() body: unknown, @Req() request: Request) {
    const auth = authOf(request);
    await this.auth.assertPassword(auth.userId, passwordInput.parse(body).password);
    await this.deps.db.transaction(async (tx) => {
      await tx.select({ id: user.id }).from(user).where(eq(user.id, auth.userId)).for('update');
      if ((await tx.$count(dispute, this.openDeletion(auth.userId))) > 0) return;
      const [made] = await tx
        .insert(dispute)
        .values({
          source: 'account_deletion',
          category: 'other',
          priority: 'high',
          accountId: auth.userId,
          contactEmail: auth.email.toLowerCase(),
          subject: 'Suppression de compte',
          locale: auth.locale,
        })
        .returning({ id: dispute.id });
      await writeAudit(tx, {
        action: 'user.deletion_requested',
        objectType: 'dispute',
        objectId: made!.id,
        actorId: auth.userId,
        correlationId: clientOf(request, this.deps.config.logHashKey).correlationId,
      });
    });
    return reply(request, status('requested'), { status: 'requested' });
  }

  private openDeletion(userId: string) {
    return and(
      eq(dispute.source, 'account_deletion'),
      eq(dispute.accountId, userId),
      ne(dispute.status, 'closed'),
    );
  }

  private changeKey(userId: string): string {
    return `email-change:${userId}`;
  }

  private send(kind: MailKind, to: string, locale: string, secrets: { token?: string } = {}) {
    const message = composeMail(kind, to, locale, this.deps.config.appBaseUrl, secrets);
    // Sans attente : la durée ne doit pas révéler si l'adresse était libre.
    void this.deps.mailer.send(message).catch((error: unknown) => {
      // Le nom seul : il porte le statut, jamais l'adresse.
      const name = error instanceof Error ? error.name : 'unknown';
      this.deps.logger.error({ event: 'mail.failed', kind, error: name }, 'envoi impossible');
    });
  }
}
