// Code SH : une personne propose avec sa source, une autre confirme. Aucune automatisation
// ne peut confirmer : la route exige une session à second facteur et un rôle.
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';
import { hsReview, product, productCompliance, type Transaction } from '@fanours/db';
import type { Request } from 'express';
import { z } from 'zod';
import { adminWrite } from '../../common/admin-write.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import { reply } from '../../common/http.js';
import { authOf } from '../auth/auth.controller.js';
import { idOutput, idParam } from '../catalog/contracts.js';
import { RequirePermission } from '../rbac/rbac.guard.js';

const proposal = z.strictObject({
  productId: z.uuid(),
  variantId: z.uuid().optional(),
  hsCode: z.string().regex(/^[0-9]{6}$/),
  sourceUrl: z.url({ protocol: /^https?$/ }).max(500),
});
const decision = z.strictObject({
  decision: z.enum(['confirm', 'reject']),
  note: z.string().trim().min(3).max(1000),
});
const listed = z.array(
  z.object({
    id: z.uuid(),
    productId: z.uuid(),
    variantId: z.uuid().nullable(),
    hsCode: z.string(),
    sourceUrl: z.string(),
    status: z.enum(['suggested', 'confirmed', 'rejected']),
    requestedBy: z.uuid(),
    reviewedBy: z.uuid().nullable(),
    note: z.string().nullable(),
  }),
);

@Controller('v1/admin/hs-reviews')
export class HsReviewController {
  constructor(@Inject(DEPS) private readonly deps: AppDeps) {}

  @RequirePermission('customs_document', 'read')
  @Get()
  async list(@Req() request: Request) {
    const rows = await this.deps.db
      .select()
      .from(hsReview)
      .orderBy(desc(hsReview.createdAt))
      .limit(200);
    return reply(request, listed, rows as z.infer<typeof listed>);
  }

  @RequirePermission('customs_document', 'update')
  @Post()
  async propose(@Body() body: unknown, @Req() request: Request) {
    const input = proposal.parse(body);
    const requestedBy = authOf(request).userId;
    const created = await adminWrite(
      this.deps,
      request,
      { action: 'hs_review.proposed', objectType: 'hs_review', metadata: { input } },
      async (tx) => {
        const [row] = await tx
          .insert(hsReview)
          .values({ ...input, requestedBy })
          .returning({ id: hsReview.id });
        return row!;
      },
    );
    return reply(request, idOutput, created);
  }

  @RequirePermission('customs_document', 'approve')
  @Post(':id/decision')
  @HttpCode(200)
  async decide(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const id = idParam.parse(key);
    const input = decision.parse(body);
    const reviewerId = authOf(request).userId;
    const done = await adminWrite(
      this.deps,
      request,
      { action: 'hs_review.decided', objectType: 'hs_review', metadata: input },
      async (tx) => {
        const [review] = await tx.select().from(hsReview).where(eq(hsReview.id, id)).for('update');
        if (!review) throw new ApiError('not_found');
        if (review.requestedBy === reviewerId) throw new ApiError('self_approval_forbidden');
        if (review.status !== 'suggested') throw new ApiError('conflict');
        const confirmed = input.decision === 'confirm';
        await tx
          .update(hsReview)
          .set({
            status: confirmed ? 'confirmed' : 'rejected',
            reviewedBy: reviewerId,
            reviewedAt: sql`now()`,
            note: input.note,
          })
          .where(and(eq(hsReview.id, id), eq(hsReview.status, 'suggested')));
        if (confirmed) await writeCode(tx, review, reviewerId);
        return { id };
      },
    );
    return reply(request, idOutput, done);
  }
}

/** La fiche douanière, que lisent les estimations, suit le code confirmé. */
async function writeCode(tx: Transaction, review: typeof hsReview.$inferSelect, reviewer: string) {
  const [item] = await tx
    .select({ origin: product.originCountry })
    .from(product)
    .where(eq(product.id, review.productId));
  const values = {
    hsCodeValidated: review.hsCode,
    reviewedBy: reviewer,
    reviewedAt: new Date(),
  };
  await tx
    .insert(productCompliance)
    .values({
      productId: review.productId,
      variantId: review.variantId,
      originCountry: item!.origin,
      ...values,
    })
    .onConflictDoUpdate({
      target: [productCompliance.productId, productCompliance.variantId],
      set: values,
    });
}
