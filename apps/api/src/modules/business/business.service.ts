import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, ne, inArray } from 'drizzle-orm';
import {
  businessAccount,
  businessDocument,
  businessReviewEvent,
  emailUser,
  type Database,
  type Transaction,
} from '@fanours/db';
import type { TriggerId } from '@fanours/domain';
import { writeAudit } from '../../common/audit.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { screenUpload } from '../../common/antivirus.js';
import { ApiError } from '../../common/errors.js';
import { storeFor } from '../../common/object-store.js';
import { signedQuery, validLink } from '../payment/documents.js';
import { ApprovalService } from '../rbac/approval.service.js';
import type { SessionContext } from '../auth/sessions.js';
import type { ProfileInput, approvalPayload } from './contracts.js';
import type { z } from 'zod';
import {
  MAX_DOCUMENTS,
  MAX_UPLOAD_BYTES,
  assertStorable,
  decryptFile,
  detectType,
  encryptFile,
} from './files.js';

type Account = typeof businessAccount.$inferSelect;
type Status = 'pending' | 'approved' | 'rejected' | 'suspended';

/** Ce préfixe empêche qu'un lien de facture ouvre un justificatif. */
const linkId = (id: string) => `business:${id}`;

@Injectable()
export class BusinessService {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(ApprovalService) private readonly approvals: ApprovalService,
  ) {}

  async mine(userId: string) {
    const [row] = await this.deps.db
      .select()
      .from(businessAccount)
      .where(eq(businessAccount.userId, userId));
    return row ? this.view(row) : null;
  }

  async save(userId: string, input: ProfileInput, correlationId: string): Promise<void> {
    await this.deps.db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(businessAccount)
        .where(eq(businessAccount.userId, userId))
        .for('update');
      if (current?.status === 'suspended') throw new ApiError('conflict');
      if (!current) {
        const [created] = await tx
          .insert(businessAccount)
          .values({ userId, ...input })
          .returning({ id: businessAccount.id });
        await this.record(tx, created!.id, userId, 'submitted', null, correlationId);
        await this.tell(tx, { id: created!.id, userId }, 'business_submitted', 'first');
        return;
      }
      // Ce qui a été vérifié a changé : la revue reprend.
      const identity =
        current.legalName !== input.legalName ||
        current.country !== input.country ||
        current.taxId !== input.taxId;
      const reopen = identity || current.status !== 'approved';
      await tx
        .update(businessAccount)
        .set({
          ...input,
          ...(reopen ? { status: 'pending', infoRequested: false, reviewNote: null } : {}),
          updatedAt: new Date(),
        })
        .where(eq(businessAccount.id, current.id));
      if (reopen) {
        await this.record(tx, current.id, userId, 'resubmitted', null, correlationId);
        await this.tell(tx, current, 'business_submitted', new Date().toISOString());
      }
    });
  }

  async upload(
    userId: string,
    input: { kind: string; name: string; type: string; content: unknown },
    correlationId: string,
  ): Promise<{ id: string }> {
    const { content } = input;
    if (!Buffer.isBuffer(content) || content.length === 0) throw new ApiError('validation_failed');
    if (content.length > MAX_UPLOAD_BYTES) throw new ApiError('payload_too_large');
    const type = detectType(content);
    if (type === null || type !== input.type) throw new ApiError('validation_failed');
    const scanStatus = await screenUpload(this.deps, {
      content,
      target: 'business_document',
      actorId: userId,
      correlationId,
    });
    assertStorable(this.deps.config, scanStatus);
    const store = this.store();

    return this.deps.db.transaction(async (tx) => {
      // Ouvert aussi aux comptes suspendus : sans pièce, la levée à deux serait impossible.
      const account = await this.owned(tx, userId);
      const kept = await tx
        .select({ sha256: businessDocument.sha256 })
        .from(businessDocument)
        .where(eq(businessDocument.businessAccountId, account.id));
      const sha256 = createHash('sha256').update(content).digest('hex');
      if (kept.length >= MAX_DOCUMENTS || kept.some((row) => row.sha256 === sha256)) {
        throw new ApiError('conflict');
      }
      const id = randomUUID();
      const storageKey = `business/${randomUUID()}`;
      await tx.insert(businessDocument).values({
        id,
        businessAccountId: account.id,
        kind: input.kind,
        fileName: input.name,
        contentType: type,
        sizeBytes: content.length,
        sha256,
        storageKey,
        scanStatus,
      });
      // Le dossier a changé : une approbation demandée avant ne vaut plus.
      await this.touch(tx, account);
      // Sous verrou : un seul essai, court.
      await store.putOnce(storageKey, encryptFile(this.deps.config.mfaEncryptionKey, content, id));
      await writeAudit(tx, {
        action: 'business_document.uploaded',
        objectType: 'business_document',
        objectId: id,
        actorId: userId,
        correlationId,
      });
      return { id };
    });
  }

  async remove(userId: string, id: string, correlationId: string): Promise<void> {
    const store = this.store();
    const key = await this.deps.db.transaction(async (tx) => {
      const account = await this.editable(tx, userId);
      // Une pièce déposée avant une approbation l'a justifiée : elle reste.
      const [retained] = await tx
        .select({ id: businessDocument.id })
        .from(businessDocument)
        .innerJoin(
          businessReviewEvent,
          and(
            eq(businessReviewEvent.businessAccountId, businessDocument.businessAccountId),
            eq(businessReviewEvent.action, 'approved'),
            gte(businessReviewEvent.createdAt, businessDocument.uploadedAt),
          ),
        )
        .where(and(eq(businessDocument.id, id), eq(businessDocument.businessAccountId, account.id)))
        .limit(1);
      if (retained) throw new ApiError('conflict');
      const [removed] = await tx
        .delete(businessDocument)
        .where(and(eq(businessDocument.id, id), eq(businessDocument.businessAccountId, account.id)))
        .returning({ storageKey: businessDocument.storageKey });
      if (!removed) throw new ApiError('not_found');
      await this.touch(tx, account);
      await writeAudit(tx, {
        action: 'business_document.removed',
        objectType: 'business_document',
        objectId: id,
        actorId: userId,
        correlationId,
      });
      return removed.storageKey;
    });
    // La ligne est déjà supprimée : un stockage en panne laisse un fichier orphelin
    // (journalisé, chiffré et injoignable), pas une erreur trompeuse.
    await store.remove(key).catch(() => {
      this.deps.logger.error({ event: 'storage.orphan', key }, 'fichier à effacer');
    });
  }

  /** File d'attente : les dossiers en attente d'abord, les plus anciens en tête. */
  async queue() {
    const rows = await this.deps.db
      .select()
      .from(businessAccount)
      .orderBy(desc(eq(businessAccount.status, 'pending')), asc(businessAccount.updatedAt))
      .limit(100);
    return rows.map((row) => ({
      id: row.id,
      legalName: row.legalName,
      country: row.country,
      status: row.status as Status,
      infoRequested: row.infoRequested,
      updatedAt: row.updatedAt.toISOString(),
    }));
  }

  async file(id: string) {
    const row = await this.find(this.deps.db, id);
    const account = await this.view(row);
    const hashes = await this.deps.db
      .select({ id: businessDocument.id, sha256: businessDocument.sha256 })
      .from(businessDocument)
      .where(eq(businessDocument.businessAccountId, id));
    const elsewhere = hashes.length
      ? await this.deps.db
          .select({ sha256: businessDocument.sha256 })
          .from(businessDocument)
          .where(
            and(
              ne(businessDocument.businessAccountId, id),
              inArray(
                businessDocument.sha256,
                hashes.map((h) => h.sha256),
              ),
            ),
          )
      : [];
    const history = await this.deps.db
      .select()
      .from(businessReviewEvent)
      .where(eq(businessReviewEvent.businessAccountId, id))
      .orderBy(asc(businessReviewEvent.createdAt));
    return {
      account: { ...account, priceGroup: row.priceGroup },
      sharedDocumentIds: hashes
        .filter((h) => elsewhere.some((other) => other.sha256 === h.sha256))
        .map((h) => h.id),
      history: history.map((event) => ({
        action: event.action,
        actorId: event.actorId,
        note: event.note,
        at: event.createdAt.toISOString(),
      })),
    };
  }

  /** Lien de cinq minutes ; chaque remise est tracée. */
  async link(actorId: string, accountId: string, documentId: string, correlationId: string) {
    const [found] = await this.deps.db
      .select({ id: businessDocument.id })
      .from(businessDocument)
      .where(
        and(eq(businessDocument.id, documentId), eq(businessDocument.businessAccountId, accountId)),
      );
    if (!found) throw new ApiError('not_found');
    await writeAudit(this.deps.db, {
      action: 'business_document.read',
      objectType: 'business_document',
      objectId: documentId,
      actorId,
      correlationId,
    });
    const query = signedQuery(this.deps.config.sessionSecret, linkId(documentId));
    return { url: `/v1/business-files/${documentId}?${query}` };
  }

  /** La signature tient lieu de session. */
  async download(id: string, expires: number, signature: string) {
    if (!validLink(this.deps.config.sessionSecret, linkId(id), expires, signature)) {
      throw new ApiError('not_found');
    }
    const [row] = await this.deps.db
      .select()
      .from(businessDocument)
      .where(eq(businessDocument.id, id));
    const stored = row ? await this.store().get(row.storageKey) : null;
    if (!row || !stored) throw new ApiError('not_found');
    return {
      content: decryptFile(this.deps.config.mfaEncryptionKey, stored, id),
      type: row.contentType,
      fileName: row.fileName.replace(/[^A-Za-z0-9._-]/g, '_'),
    };
  }

  /** Première personne : la demande d'approbation, avec le groupe tarifaire proposé. */
  async requestApproval(
    actor: SessionContext,
    id: string,
    input: { priceGroup: string | null; note: string },
    correlationId: string,
  ) {
    const account = await this.find(this.deps.db, id);
    if (account.userId === actor.userId) throw new ApiError('self_approval_forbidden');
    if (account.status === 'rejected') throw new ApiError('conflict');
    await this.assertProven(this.deps.db, id);
    const created = await this.approvals.request(
      actor,
      {
        kind: 'business_verification',
        payload: {
          businessAccountId: id,
          priceGroup: input.priceGroup,
          revision: account.updatedAt.toISOString(),
          note: input.note,
        },
      },
      correlationId,
    );
    await this.record(this.deps.db, id, actor.userId, 'approval_requested', input.note);
    return created;
  }

  /** Effet de la demande approuvée, dans la transaction qui la consomme. */
  async approve(
    tx: Transaction,
    payload: z.infer<typeof approvalPayload>,
    context: { approvalId: string; actorId: string; correlationId: string },
  ): Promise<void> {
    const account = await this.find(tx, payload.businessAccountId, true);
    // Le dossier relu doit être celui que les deux personnes ont vu.
    if (account.updatedAt.toISOString() !== payload.revision) throw new ApiError('conflict');
    if (account.userId === context.actorId) throw new ApiError('self_approval_forbidden');
    await this.assertProven(tx, account.id);
    await tx
      .update(businessAccount)
      .set({
        status: 'approved',
        priceGroup: payload.priceGroup,
        approvalId: context.approvalId,
        reviewNote: null,
        infoRequested: false,
        updatedAt: new Date(),
      })
      .where(eq(businessAccount.id, account.id));
    await this.record(tx, account.id, context.actorId, 'approved', payload.note);
    await this.tell(tx, account, 'business_approved', `${context.approvalId}`);
  }

  /** Refuser, demander une pièce ou suspendre n'accorde rien : une personne suffit. */
  async decide(
    actorId: string,
    id: string,
    input: { decision: 'rejected' | 'needs_information' | 'suspended'; note: string },
    correlationId: string,
  ): Promise<void> {
    await this.deps.db.transaction(async (tx) => {
      const account = await this.find(tx, id, true);
      if (account.userId === actorId) throw new ApiError('self_approval_forbidden');
      // Une suspension ne se lève que par l'approbation, donc à deux personnes.
      if (account.status === 'suspended') throw new ApiError('conflict');
      const needs = input.decision === 'needs_information';
      const stamp = new Date();
      await tx
        .update(businessAccount)
        .set({
          status: needs ? 'pending' : input.decision,
          infoRequested: needs,
          reviewNote: input.note,
          updatedAt: stamp,
        })
        .where(eq(businessAccount.id, id));
      await this.record(tx, id, actorId, input.decision, input.note);
      await this.tell(tx, account, `business_${input.decision}` as TriggerId, stamp.toISOString());
      await writeAudit(tx, {
        action: `business_account.${input.decision}`,
        objectType: 'business_account',
        objectId: id,
        actorId,
        correlationId,
      });
    });
  }

  private async assertProven(db: Database | Transaction, accountId: string): Promise<void> {
    const [proof] = await db
      .select({ id: businessDocument.id })
      .from(businessDocument)
      .where(eq(businessDocument.businessAccountId, accountId))
      .limit(1);
    if (!proof) throw new ApiError('conflict');
  }

  private tell(
    tx: Transaction,
    account: Pick<Account, 'id' | 'userId'>,
    template: TriggerId,
    key: string,
  ) {
    return emailUser(tx, account.userId, template, `${template}:${account.id}:${key}`, {
      path: 'account/professionnel',
    });
  }

  private async record(
    db: Database | Transaction,
    businessAccountId: string,
    actorId: string,
    action: string,
    note: string | null,
    correlationId?: string,
  ): Promise<void> {
    await db.insert(businessReviewEvent).values({ businessAccountId, actorId, action, note });
    // Les actions de l'équipe sont déjà tracées par leur appelant.
    if (correlationId) {
      await writeAudit(db, {
        action: `business_account.${action}`,
        objectType: 'business_account',
        objectId: businessAccountId,
        actorId,
        correlationId,
      });
    }
  }

  private async find(db: Database | Transaction, id: string, lock = false): Promise<Account> {
    const query = db.select().from(businessAccount).where(eq(businessAccount.id, id));
    const [row] = await (lock ? query.for('update') : query);
    if (!row) throw new ApiError('not_found');
    return row;
  }

  private async editable(tx: Transaction, userId: string): Promise<Account> {
    const row = await this.owned(tx, userId);
    if (row.status === 'suspended') throw new ApiError('conflict');
    return row;
  }

  private async owned(tx: Transaction, userId: string): Promise<Account> {
    const [row] = await tx
      .select()
      .from(businessAccount)
      .where(eq(businessAccount.userId, userId))
      .for('update');
    if (!row) throw new ApiError('not_found');
    return row;
  }

  private async touch(tx: Transaction, account: Account): Promise<void> {
    await tx
      .update(businessAccount)
      .set({ updatedAt: new Date() })
      .where(eq(businessAccount.id, account.id));
  }

  private store() {
    const store = storeFor(this.deps);
    if (!store) throw new ApiError('upstream_unavailable');
    return store;
  }

  private async view(row: Account) {
    const documents = await this.deps.db
      .select()
      .from(businessDocument)
      .where(eq(businessDocument.businessAccountId, row.id))
      .orderBy(asc(businessDocument.uploadedAt));
    return {
      id: row.id,
      legalName: row.legalName,
      tradeName: row.tradeName,
      country: row.country,
      address: row.address,
      taxId: row.taxId,
      phone: row.phone,
      contactRole: row.contactRole,
      status: row.status as Status,
      // Le groupe ne vaut qu'une fois le dossier approuvé.
      priceGroup: row.status === 'approved' ? row.priceGroup : null,
      reviewNote: row.reviewNote,
      infoRequested: row.infoRequested,
      updatedAt: row.updatedAt.toISOString(),
      documents: documents.map((document) => ({
        id: document.id,
        kind: document.kind as 'company_registration',
        fileName: document.fileName,
        sizeBytes: document.sizeBytes,
        scanStatus: document.scanStatus,
        uploadedAt: document.uploadedAt.toISOString(),
      })),
    };
  }
}
