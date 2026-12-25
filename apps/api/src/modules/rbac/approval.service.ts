import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { adminActionApproval, user, type Transaction } from '@fanours/db';
import { approversFor, type ApprovalKind } from '@fanours/domain';
import { writeAudit } from '../../common/audit.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import { rolesOf, type SessionContext } from '../auth/sessions.js';

const TTL_MS = 24 * 60 * 60 * 1000;

export interface Money {
  readonly amount: string;
  readonly currency: string;
}

export interface ApprovalRequest {
  readonly kind: ApprovalKind;
  readonly payload: Record<string, unknown>;
  readonly money?: Money | undefined;
}

/** NUMERIC(18,4) : « 12.5 » et « 12.5000 » sont le même montant. */
function canonicalAmount(amount: string): string {
  const match = /^(\d{1,14})(?:\.(\d{1,4}))?$/.exec(amount);
  if (!match) throw new ApiError('validation_failed');
  const [, integer = '', fraction = ''] = match;
  return `${BigInt(integer)}.${fraction.padEnd(4, '0')}`;
}

/** Empreinte de tout ce qui est approuvé, à clés triées. */
function requestHash({ kind, payload, money }: ApprovalRequest): string {
  const signed = {
    kind,
    payload,
    amount: money ? canonicalAmount(money.amount) : null,
    currency: money?.currency ?? null,
  };
  const canonical = JSON.stringify(signed, (_key, value: unknown) =>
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
    input: Omit<ApprovalRequest, 'money'>,
    correlationId: string,
    money?: Money,
  ): Promise<{ id: string }> {
    this.assertVerified(actor);
    if (approversFor(actor.roles, input.kind).length === 0) throw new ApiError('forbidden');
    return this.deps.db.transaction(async (tx) => {
      const [created] = await tx
        .insert(adminActionApproval)
        .values({
          kind: input.kind,
          payload: input.payload,
          payloadHash: requestHash({ ...input, money }),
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

  /** Demandes encore ouvertes d'un type, les plus récentes d'abord. */
  async pending(kind: ApprovalKind) {
    const rows = await this.deps.db
      .select()
      .from(adminActionApproval)
      .where(
        and(
          eq(adminActionApproval.kind, kind),
          inArray(adminActionApproval.approvalStatus, ['pending', 'approved']),
          sql`${adminActionApproval.expiresAt} > now()`,
        ),
      )
      .orderBy(desc(adminActionApproval.createdAt))
      .limit(100);
    return rows.map((row) => ({
      id: row.id,
      status: row.approvalStatus,
      requestedBy: row.requestedBy,
      change: row.payload,
    }));
  }

  /** Une demande d'un autre type est introuvable par cette route. */
  async get(kind: ApprovalKind, id: string) {
    const [row] = await this.deps.db
      .select()
      .from(adminActionApproval)
      .where(and(eq(adminActionApproval.id, id), eq(adminActionApproval.kind, kind)));
    if (!row) throw new ApiError('not_found');
    return row;
  }

  /** Atomique : la mise à jour conditionnelle ne réussit qu'une fois. */
  async approve(actor: SessionContext, id: string, correlationId: string): Promise<void> {
    this.assertVerified(actor);
    await this.deps.db.transaction(async (tx) => {
      const found = await this.find(tx, id);
      if (found.requestedBy === actor.userId) throw new ApiError('self_approval_forbidden');
      await this.assertStillAllowed(tx, found.requestedBy, actor.userId, found.kind);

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
    request: ApprovalRequest,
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
      if (found.kind !== request.kind || found.payloadHash !== requestHash(request)) {
        throw new ApiError('conflict');
      }
      if (found.approvedBy === null) throw new ApiError('conflict');
      // Une approbation ne survit ni à une suspension ni à un retrait de rôle.
      await this.assertStillAllowed(tx, found.requestedBy, found.approvedBy, found.kind);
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

  /** Statuts et rôles relus en base au moment d'agir. */
  private async assertStillAllowed(
    tx: Transaction,
    requesterId: string,
    approverId: string,
    kind: string,
  ): Promise<void> {
    const active = async (userId: string) => {
      const [account] = await tx
        .select({ status: user.status })
        .from(user)
        .where(eq(user.id, userId));
      return account?.status === 'active';
    };
    if (!(await active(requesterId)) || !(await active(approverId))) {
      throw new ApiError('forbidden');
    }
    const allowed = approversFor(await rolesOf(tx, requesterId), kind as ApprovalKind);
    const current = await rolesOf(tx, approverId);
    if (!current.some((role) => allowed.includes(role))) throw new ApiError('forbidden');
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
