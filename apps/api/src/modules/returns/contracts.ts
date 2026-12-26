import { DISPUTE_CATEGORIES, RETURN_STATUSES, SUPPORT_TEAMS } from '@fanours/domain';
import { z } from 'zod';

const text = z.string().trim().min(3).max(2000);
const message = z.string().trim().min(1).max(2000);

export const listQuery = z.strictObject({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});
export const returnBody = z.strictObject({
  reason: text,
  items: z
    .array(z.strictObject({ orderLineId: z.uuid(), quantity: z.number().int().min(1) }))
    .min(1)
    .max(200)
    .refine((items) => new Set(items.map((i) => i.orderLineId)).size === items.length),
});
export const returnMove = z.strictObject({
  status: z.enum(RETURN_STATUSES),
  note: z.string().trim().min(3).max(1000).optional(),
  /** Exigé pour « remboursé » : le remboursement qui solde ce retour. */
  refundId: z.uuid().optional(),
});
export const disputeBody = z.strictObject({ category: z.enum(DISPUTE_CATEGORIES), body: text });
export const buyerMessage = z.strictObject({ body: message });
export const staffMessage = z.strictObject({ body: message, internal: z.boolean().default(false) });
export const escalation = z.strictObject({ team: z.enum(SUPPORT_TEAMS) });
export const closing = z.strictObject({ reason: text });

export const returnView = z.object({
  id: z.uuid(),
  orderId: z.uuid(),
  status: z.enum(RETURN_STATUSES),
  reason: z.string(),
  note: z.string().nullable(),
  createdAt: z.iso.datetime(),
  items: z.array(z.strictObject({ orderLineId: z.uuid(), quantity: z.number().int() })),
});
export const disputeView = z.object({
  id: z.uuid(),
  orderId: z.uuid(),
  category: z.enum(DISPUTE_CATEGORIES),
  status: z.enum(['open', 'escalated', 'closed']),
  team: z.enum(SUPPORT_TEAMS).nullable(),
  closingReason: z.string().nullable(),
  createdAt: z.iso.datetime(),
  messages: z.array(
    z.strictObject({
      fromBuyer: z.boolean(),
      internal: z.boolean(),
      body: z.string(),
      at: z.iso.datetime(),
    }),
  ),
});
export const aftersales = z.strictObject({
  /** Lignes de la commande : une demande de retour les désigne. */
  lines: z.array(
    z.strictObject({
      orderLineId: z.uuid(),
      sku: z.string(),
      name: z.string(),
      quantity: z.number().int(),
    }),
  ),
  returns: z.array(returnView),
  disputes: z.array(disputeView),
});
