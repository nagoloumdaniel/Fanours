// Centre de notifications du compte, et file d'e-mails côté équipe.
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { and, count, desc, eq, isNull, sql } from 'drizzle-orm';
import { emailDelivery, notification, notificationPreference } from '@fanours/db';
import { NOTIFICATION_CHANNELS, NOTIFICATION_TYPES, OPTIONAL_NOTIFICATIONS } from '@fanours/domain';
import type { Request } from 'express';
import { z } from 'zod';
import { adminWrite } from '../../common/admin-write.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import { reply } from '../../common/http.js';
import { authOf } from '../auth/auth.controller.js';
import { idOutput, idParam } from '../catalog/contracts.js';
import { RequirePermission } from '../rbac/rbac.guard.js';

const type = z.enum(NOTIFICATION_TYPES);

const list = z.strictObject({
  unread: z.number().int(),
  notifications: z.array(
    z.strictObject({
      id: z.uuid(),
      type,
      /** Page à ouvrir, relative à la langue. */
      path: z.string(),
      reference: z.string(),
      amountMinor: z.number().int().nullable(),
      currency: z.string().nullable(),
      read: z.boolean(),
      createdAt: z.iso.datetime(),
    }),
  ),
});

const preference = z.strictObject({
  type,
  channel: z.enum(NOTIFICATION_CHANNELS),
  enabled: z.boolean(),
});
const preferences = z.strictObject({ preferences: z.array(preference) });

/** Les anciennes lignes ne portent que la commande. */
interface Payload {
  readonly path?: string;
  readonly reference?: string;
  readonly orderId?: string;
  readonly orderNumber?: string;
  readonly amountMinor?: number;
  readonly currency?: string;
}

/** Toujours filtré par compte : la notification d'un autre n'existe pas. */
@Controller('v1')
export class NotificationController {
  constructor(@Inject(DEPS) private readonly deps: AppDeps) {}

  @Get('notifications')
  async list(@Query() query: unknown, @Req() request: Request) {
    const { filter } = z
      .strictObject({ filter: z.enum(['all', 'unread']).default('all') })
      .parse(query);
    const { userId } = authOf(request);
    const mine = eq(notification.userId, userId);
    const unread = and(mine, isNull(notification.readAt));
    const rows = await this.deps.db
      .select()
      .from(notification)
      .where(filter === 'unread' ? unread : mine)
      .orderBy(desc(notification.createdAt))
      .limit(100);
    const [waiting] = await this.deps.db.select({ n: count() }).from(notification).where(unread);
    return reply(request, list, {
      unread: waiting!.n,
      notifications: rows.map((row) => {
        const payload = row.payload as Payload;
        return {
          id: row.id,
          type: row.type as 'payment_succeeded',
          path: payload.path ?? `commandes/${payload.orderId}`,
          reference: payload.reference ?? payload.orderNumber ?? '',
          amountMinor: payload.amountMinor ?? null,
          currency: payload.currency ?? null,
          read: row.readAt !== null,
          createdAt: row.createdAt.toISOString(),
        };
      }),
    });
  }

  @Post('notifications/read-all')
  @HttpCode(200)
  async readAll(@Req() request: Request) {
    await this.deps.db
      .update(notification)
      .set({ readAt: sql`now()` })
      .where(and(eq(notification.userId, authOf(request).userId), isNull(notification.readAt)));
    return reply(request, z.strictObject({}), {});
  }

  @Post('notifications/:id/read')
  @HttpCode(200)
  async read(@Param('id') key: string, @Req() request: Request) {
    const id = idParam.parse(key);
    const [found] = await this.deps.db
      .update(notification)
      .set({ readAt: sql`coalesce(${notification.readAt}, now())` })
      .where(and(eq(notification.id, id), eq(notification.userId, authOf(request).userId)))
      .returning({ id: notification.id });
    if (!found) throw new ApiError('not_found');
    return reply(request, idOutput, found);
  }

  @Get('notification-preferences')
  async preferences(@Req() request: Request) {
    const rows = await this.deps.db
      .select()
      .from(notificationPreference)
      .where(eq(notificationPreference.userId, authOf(request).userId));
    const off = new Set(rows.filter((r) => !r.enabled).map((r) => `${r.type}:${r.channel}`));
    // Seuls les messages qui se coupent sont des réglages ; les autres partent toujours.
    return reply(request, preferences, {
      preferences: OPTIONAL_NOTIFICATIONS.flatMap((kind) =>
        NOTIFICATION_CHANNELS.map((channel) => ({
          type: kind,
          channel,
          enabled: !off.has(`${kind}:${channel}`),
        })),
      ),
    });
  }

  @Put('notification-preferences')
  async update(@Body() body: unknown, @Req() request: Request) {
    const input = preference.parse(body);
    // Commande, compte et sécurité ne se coupent pas.
    if (!OPTIONAL_NOTIFICATIONS.includes(input.type)) throw new ApiError('validation_failed');
    await this.deps.db
      .insert(notificationPreference)
      .values({ userId: authOf(request).userId, ...input })
      .onConflictDoUpdate({
        target: [
          notificationPreference.userId,
          notificationPreference.type,
          notificationPreference.channel,
        ],
        set: { enabled: input.enabled },
      });
    return reply(request, preference, input);
  }
}

/** E-mails mis à l'écart après tous leurs essais : liste et réémission. */
@Controller('v1/admin/emails')
export class EmailQueueController {
  constructor(@Inject(DEPS) private readonly deps: AppDeps) {}

  @RequirePermission('order', 'update')
  @Get('dead')
  async dead(@Req() request: Request) {
    const rows = await this.deps.db
      .select()
      .from(emailDelivery)
      .where(eq(emailDelivery.status, 'dead'))
      .orderBy(desc(emailDelivery.createdAt))
      .limit(100);
    return reply(request, z.unknown(), {
      emails: rows.map((row) => ({
        id: row.id,
        template: row.templateKey,
        locale: row.locale,
        attempts: row.attempts,
        lastError: row.lastError,
        createdAt: row.createdAt.toISOString(),
      })),
    });
  }

  @RequirePermission('order', 'update')
  @Post(':id/retry')
  @HttpCode(200)
  async retry(@Param('id') key: string, @Req() request: Request) {
    const id = idParam.parse(key);
    const done = await adminWrite(
      this.deps,
      request,
      { action: 'email.retried', objectType: 'email_delivery' },
      async (tx) => {
        const [row] = await tx
          .update(emailDelivery)
          .set({ status: 'pending', attempts: 0, nextAttemptAt: sql`now()` })
          .where(and(eq(emailDelivery.id, id), eq(emailDelivery.status, 'dead')))
          .returning({ id: emailDelivery.id });
        if (!row) throw new ApiError('not_found');
        return row;
      },
    );
    return reply(request, idOutput, done);
  }
}
