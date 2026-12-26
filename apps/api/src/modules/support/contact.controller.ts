// Formulaire de contact public. Aucune clé tierce : piège à robots, limites par
// adresse, par e-mail et globale. Aucun e-mail automatique vers l'adresse saisie.
import { Body, Controller, HttpCode, Inject, Post, Req } from '@nestjs/common';
import { and, eq, ne } from 'drizzle-orm';
import { dispute, disputeMessage } from '@fanours/db';
import { SUPPORTED_LOCALES } from '@fanours/i18n';
import type { Request } from 'express';
import { z } from 'zod';
import { hmac } from '../../common/crypto.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { clientOf, reply } from '../../common/http.js';
import { text } from '../../common/input.js';
import { RATE_LIMITS, rateLimit } from '../../common/rate-limit.js';
import { Access } from '../auth/auth.guard.js';

const MAX_OPEN = 5;

const input = z.strictObject({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  subject: text().trim().min(3).max(150),
  message: text().trim().min(3).max(2000),
  locale: z.enum(SUPPORTED_LOCALES),
  /** Champ masqué : un humain le laisse vide. */
  website: z.string().max(200),
});

const output = z.strictObject({ status: z.literal('received') });

@Controller('v1/contact')
export class ContactController {
  constructor(@Inject(DEPS) private readonly deps: AppDeps) {}

  @Access('public')
  @Post()
  @HttpCode(202)
  async send(@Body() body: unknown, @Req() request: Request) {
    const found = input.parse(body);
    const { redis, config } = this.deps;
    const { ipHash, correlationId } = clientOf(request, config.logHashKey);
    await rateLimit(redis, `contact-ip:${ipHash}`, RATE_LIMITS.contact);
    const done = reply(request, output, { status: 'received' });
    // Même réponse : le robot n'apprend rien.
    if (found.website !== '') return done;
    await rateLimit(
      redis,
      `contact:${hmac(config.logHashKey, found.email)}`,
      RATE_LIMITS.contactEmail,
    );
    await rateLimit(redis, 'contact-all', RATE_LIMITS.contactAll);

    await this.deps.db.transaction(async (tx) => {
      const open = await tx.$count(
        dispute,
        and(eq(dispute.contactEmail, found.email), ne(dispute.status, 'closed')),
      );
      // Même réponse au plafond, sans écriture : un tiers n'apprend pas les dossiers ouverts.
      if (open >= MAX_OPEN) {
        this.deps.logger.info({ correlation_id: correlationId }, 'support.contact_capped');
        return;
      }
      const [made] = await tx
        .insert(dispute)
        .values({
          source: 'contact',
          category: 'other',
          contactEmail: found.email,
          subject: found.subject,
          locale: found.locale,
        })
        .returning({ id: dispute.id });
      await tx.insert(disputeMessage).values({ disputeId: made!.id, body: found.message });
      this.deps.logger.info(
        { correlation_id: correlationId, ticket: made!.id },
        'support.contact_received',
      );
    });
    return done;
  }
}
