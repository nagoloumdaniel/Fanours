import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { adminActionApproval, type Transaction } from '@fanours/db';
import { approversFor, type ApprovalKind } from '@fanours/domain';
import { writeAudit } from '../../common/audit.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import { rolesOf, type SessionContext } from '../auth/sessions.js';

const TTL_MS = 24 * 60 * 60 * 1000;

/** JSON à clés triées : la même demande donne toujours la même empreinte. */
function payloadHash(payload: Record<string, unknown>): string {
  const canonical = JSON.stringify(payload, (_key, value: unknown) =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
      : value,
  );
  return createHash('sha256').update(canonical).digest('hex');
}

@Injectable()
export class ApprovalService {
  constructor(@Inject(DEPS) private readonly deps: AppDeps) {}

  async request(
    actor: SessionContext,
    input: { kind: ApprovalKind; payload: Record<string, unknown> },
    correlationId: string,
    money?: { amount: string; currency: string },
  ): Promise<{ id: string }> {
    this.assertVerified(actor);
    if (approversFor(actor.roles, input.kind).length === 0) throw new ApiError('forbidden');
    return this.deps.db.transaction(async (tx) => {
      const [created] = await tx
        .insert(adminActionApproval)
        .values({
          kind: input.kind,
          payload: input.payload,
          payloadHash: payloadHash(input.payload),
          amount: money?.amount ?? null,
          currency: money?.currency ?? null,
          requestedBy: actor.userId,
          correlationId,
          expiresAt: new Date(Date.now() + TTL_MS),
        })
        .onConflictDoNothing()
        .returning({ id: adminActionApproval.id });
      if (!created) throw new ApiError('conflict');
      await writeAudit(tx, this.event('approval.requested', actor, created.id, correlationId));
      return created;
    });
  }

  /** Atomique : la mise à jour conditionnelle ne réussit qu'une fois. */
  async approve(actor: SessionContext, id: string, correlationId: string): Promise<void> {
    this.assertVerified(actor);
    await this.deps.db.transaction(async (tx) => {
      const found = await this.find(tx, id);
      if (found.requestedBy === actor.userId) throw new ApiError('self_approval_forbidden');
      // Rôles relus maintenant : un demandeur déchu ne se fait plus approuver.
      const allowed = approversFor(
        await rolesOf(tx, found.requestedBy),
        found.kind as ApprovalKind,
      );
      const current = await rolesOf(tx, actor.userId);
      if (!current.some((role) => allowed.includes(role))) throw new ApiError('forbidden');

      const updated = await tx
        .update(adminActionApproval)
        .set({ approvalStatus: 'approved', approvedBy: actor.userId })
        .where(this.open(id, 'pending'))
        .returning({ id: adminActionApproval.id });
      if (updated.length === 0) throw new ApiError('conflict');
      await writeAudit(tx, this.event('approval.approved', actor, id, correlationId));
    });
  }

  /**
   * Consomme l'approbation et applique `effect` dans la même transaction : un
   * échec laisse la demande approuvée. Un effet externe (paiement) doit passer
   * par l'outbox, écrite dans `effect`.
   */
  async execute(
    actor: SessionContext,
    id: string,
    payload: Record<string, unknown>,
    executionRef: string,
    correlationId: string,
    effect: (tx: Transaction) => Promise<void> = () => Promise.resolve(),
  ): Promise<void> {
    this.assertVerified(actor);
    await this.deps.db.transaction(async (tx) => {
      const found = await this.find(tx, id);
      if (actor.userId !== found.requestedBy && actor.userId !== found.approvedBy) {
        throw new ApiError('forbidden');
      }
      // Ce qui s'exécute est exactement ce qui a été approuvé.
      if (found.payloadHash !== payloadHash(payload)) throw new ApiError('conflict');
      const updated = await tx
        .update(adminActionApproval)
        .set({ approvalStatus: 'executed', executionRef })
        .where(this.open(id, 'approved'))
        .returning({ id: adminActionApproval.id });
      if (updated.length === 0) throw new ApiError('conflict');
      await effect(tx);
      await writeAudit(tx, this.event('approval.executed', actor, id, correlationId));
    });
  }

  private assertVerified(actor: SessionContext): void {
    if (!actor.mfaEnabled || actor.state !== 'authenticated') throw new ApiError('mfa_required');
  }

  private open(id: string, status: 'pending' | 'approved') {
    return and(
      eq(adminActionApproval.id, id),
      eq(adminActionApproval.approvalStatus, status),
      sql`${adminActionApproval.expiresAt} > clock_timestamp()`,
    );
  }

  private async find(tx: Transaction, id: string) {
    const [found] = await tx
      .select()
      .from(adminActionApproval)
      .where(eq(adminActionApproval.id, id));
    if (!found) throw new ApiError('not_found');
    return found;
  }

  private event(action: string, actor: SessionContext, id: string, correlationId: string) {
    return {
      action,
      objectType: 'admin_action_approval',
      objectId: id,
      actorId: actor.userId,
      correlationId,
    };
  }
}
