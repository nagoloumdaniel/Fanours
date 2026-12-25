import { and, eq } from 'drizzle-orm';
import { currency, type Database, type Transaction } from '@fanours/db';
import { ApiError } from './errors.js';

/** Une devise fermée en base est refusée, même si des prix existent encore. */
export async function assertCurrency(db: Database | Transaction, code: string): Promise<void> {
  const [open] = await db
    .select()
    .from(currency)
    .where(and(eq(currency.code, code), eq(currency.isEnabled, true)));
  if (!open) throw new ApiError('validation_failed');
}
