import { ORDER_STATUSES } from '@fanours/domain';
import { z } from 'zod';
import { text } from '../../common/input.js';

const day = z.iso.date();

const filters = {
  status: z.enum(ORDER_STATUSES).optional(),
  country: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .optional(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .optional(),
  /** Début du numéro de commande. */
  q: z
    .string()
    .regex(/^[A-Za-z0-9-]{1,20}$/)
    .optional(),
  from: day.optional(),
  to: day.optional(),
};

export const listQuery = z.strictObject({
  ...filters,
  after: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export type ListQuery = z.infer<typeof listQuery>;

export const exportInput = z.strictObject({
  ids: z.array(z.uuid()).min(1).max(200).optional(),
  ...filters,
});

export const noteInput = z.strictObject({ body: text().trim().min(1).max(1000) });

export const transitionInput = z.strictObject({ transitionId: z.string().max(8) });
