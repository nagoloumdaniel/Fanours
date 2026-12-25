'use client';

import { useI18n, type MessageKey } from '@fanours/i18n';
import { useFormats } from '@/lib/shop';

export interface TotalRow {
  readonly label: MessageKey;
  readonly amountMinor: number;
}

export function Totals({
  rows,
  totalMinor,
  currency,
}: {
  readonly rows: readonly TotalRow[];
  readonly totalMinor: number | null;
  readonly currency: string;
}) {
  const { t } = useI18n();
  const { money } = useFormats();
  return (
    <dl className="m-0 flex flex-col gap-1">
      {rows.map((row) => (
        <div key={row.label} className="flex flex-wrap justify-between gap-x-4">
          <dt className="text-muted">{t(row.label)}</dt>
          <dd className="m-0 tabular-nums">{money(row.amountMinor, currency)}</dd>
        </div>
      ))}
      {totalMinor !== null && (
        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-4">
          <dt className="font-semibold">{t('checkout.total.due')}</dt>
          <dd className="m-0 font-heading text-xl font-bold tabular-nums">
            {money(totalMinor, currency)}
          </dd>
        </div>
      )}
    </dl>
  );
}
