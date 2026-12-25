import { sql } from 'drizzle-orm';

export const QUOTE_STATUSES = [
  'submitted',
  'sent',
  'negotiating',
  'expired',
  'rejected',
  'converted',
  'closed',
] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

/** Une offre dont la validité est passée se lit « expirée » ; la ligne ne bouge pas. */
export const effectiveStatus = sql<QuoteStatus>`CASE
  WHEN quote_request.status IN ('sent', 'negotiating') AND (
    SELECT r.valid_until FROM quote_revision r
    WHERE r.quote_id = quote_request.id AND r.sent_at IS NOT NULL
    ORDER BY r.revision_no DESC LIMIT 1
  ) <= now() THEN 'expired'
  ELSE quote_request.status END`;
