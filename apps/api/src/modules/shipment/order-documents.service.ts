// Justificatifs d'une expédition : déposés par une personne, validés par une autre.
import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, isNotNull } from 'drizzle-orm';
import { orderDocument, orders, type Database, type Transaction } from '@fanours/db';
import { screenUpload } from '../../common/antivirus.js';
import { writeAudit } from '../../common/audit.js';
import { assertNotOwn } from '../../common/own-order.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import {
  assertStorable,
  decryptFile,
  detectType,
  encryptFile,
  MAX_UPLOAD_BYTES,
} from '../business/files.js';
import { storeFor } from '../../common/object-store.js';
import { signedQuery, validLink } from '../payment/documents.js';

const MAX_ORDER_DOCUMENTS = 20;
/** Avant la remise au transporteur : ensuite, le dossier est figé. */
const OPEN = ['paid', 'awaiting_review', 'confirmed', 'processing'];
const linkId = (id: string) => `order-document:${id}`;

@Injectable()
export class OrderDocumentsService {
  constructor(@Inject(DEPS) private readonly deps: AppDeps) {}

  async upload(
    actorId: string,
    orderId: string,
    input: { name: string; reference: string; fileName: string; type: string; content: unknown },
    correlationId: string,
  ): Promise<{ id: string }> {
    const { content } = input;
    if (!Buffer.isBuffer(content) || content.length === 0) throw new ApiError('validation_failed');
    if (content.length > MAX_UPLOAD_BYTES) throw new ApiError('payload_too_large');
    const type = detectType(content);
    if (type === null || type !== input.type) throw new ApiError('validation_failed');
    const scanStatus = await screenUpload(this.deps, {
      content,
      target: 'order_document',
      actorId,
      correlationId,
    });
    assertStorable(this.deps.config, scanStatus);
    const store = this.store();

    return this.deps.db.transaction(async (tx) => {
      await this.open(tx, actorId, orderId);
      const kept = await tx
        .select({ name: orderDocument.name, sha256: orderDocument.sha256 })
        .from(orderDocument)
        .where(eq(orderDocument.orderId, orderId));
      const sha256 = createHash('sha256').update(content).digest('hex');
      const same = kept.some((row) => row.name === input.name && row.sha256 === sha256);
      if (kept.length >= MAX_ORDER_DOCUMENTS || same) throw new ApiError('conflict');
      const id = randomUUID();
      const storageKey = `orders/${randomUUID()}`;
      await tx.insert(orderDocument).values({
        id,
        orderId,
        name: input.name,
        reference: input.reference,
        fileName: input.fileName,
        contentType: type,
        sizeBytes: content.length,
        sha256,
        storageKey,
        scanStatus,
        uploadedBy: actorId,
      });
      // Sous verrou : un seul essai, court.
      await store.putOnce(storageKey, encryptFile(this.deps.config.mfaEncryptionKey, content, id));
      await this.audit(tx, 'order_document.uploaded', id, actorId, correlationId);
      return { id };
    });
  }

  async validate(actorId: string, id: string, correlationId: string): Promise<void> {
    await this.deps.db.transaction(async (tx) => {
      const found = await this.find(tx, id);
      if (found.uploadedBy === actorId) throw new ApiError('self_approval_forbidden');
      await this.open(tx, actorId, found.orderId);
      const [done] = await tx
        .update(orderDocument)
        .set({ validatedBy: actorId, validatedAt: new Date() })
        .where(and(eq(orderDocument.id, id), eq(orderDocument.uploadedBy, found.uploadedBy)))
        .returning({ id: orderDocument.id });
      if (!done || found.validatedBy) throw new ApiError('conflict');
      await this.audit(tx, 'order_document.validated', id, actorId, correlationId);
    });
  }

  async list(orderId: string) {
    const rows = await this.deps.db
      .select()
      .from(orderDocument)
      .where(eq(orderDocument.orderId, orderId))
      .orderBy(asc(orderDocument.uploadedAt));
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      reference: row.reference,
      fileName: row.fileName,
      validated: row.validatedBy !== null,
    }));
  }

  /** Seuls les justificatifs validés comptent au contrôle avant expédition. */
  validated(tx: Transaction, orderId: string) {
    return tx
      .select({ name: orderDocument.name, reference: orderDocument.reference })
      .from(orderDocument)
      .where(and(eq(orderDocument.orderId, orderId), isNotNull(orderDocument.validatedBy)))
      .orderBy(asc(orderDocument.uploadedAt));
  }

  async link(actorId: string, id: string, correlationId: string): Promise<{ url: string }> {
    await this.find(this.deps.db, id);
    await this.audit(this.deps.db, 'order_document.read', id, actorId, correlationId);
    const query = signedQuery(this.deps.config.sessionSecret, linkId(id));
    return { url: `/v1/order-document-files/${id}?${query}` };
  }

  /** La signature tient lieu de session. */
  async download(id: string, expires: number, signature: string) {
    if (!validLink(this.deps.config.sessionSecret, linkId(id), expires, signature)) {
      throw new ApiError('not_found');
    }
    const row = await this.find(this.deps.db, id);
    const stored = await this.store().get(row.storageKey);
    if (!stored) throw new ApiError('not_found');
    return {
      content: decryptFile(this.deps.config.mfaEncryptionKey, stored, id),
      type: row.contentType,
      fileName: row.fileName.replace(/[^A-Za-z0-9._-]/g, '_'),
    };
  }

  private async find(db: Database | Transaction, id: string) {
    const [found] = await db.select().from(orderDocument).where(eq(orderDocument.id, id));
    if (!found) throw new ApiError('not_found');
    return found;
  }

  /** Commande verrouillée, encore à préparer, et pas celle de la personne qui agit. */
  private async open(tx: Transaction, actorId: string, orderId: string): Promise<void> {
    const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
    if (!order) throw new ApiError('not_found');
    assertNotOwn(actorId, order.userId);
    if (!OPEN.includes(order.status)) throw new ApiError('conflict');
  }

  private audit(
    db: Database | Transaction,
    action: string,
    id: string,
    actorId: string,
    correlationId: string,
  ) {
    return writeAudit(db, {
      action,
      objectType: 'order_document',
      objectId: id,
      actorId,
      correlationId,
    });
  }

  private store() {
    const store = storeFor(this.deps);
    if (!store) throw new ApiError('upstream_unavailable');
    return store;
  }
}
