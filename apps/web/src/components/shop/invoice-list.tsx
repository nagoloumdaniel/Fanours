'use client';

import { useI18n } from '@fanours/i18n';
import { Button } from '@fanours/ui';
import { Download } from 'lucide-react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { useSubmit } from '@/lib/forms';
import { pathFor } from '@/lib/locale';
import { useFormats } from '@/lib/shop';
import type { Invoice } from '@/lib/shop-types';
import { FormError } from '../auth/parts';

export function InvoiceList({
  invoices,
  csrf,
  withOrder = false,
}: {
  readonly invoices: readonly Invoice[];
  readonly csrf: string;
  readonly withOrder?: boolean;
}) {
  const { locale, t } = useI18n();
  const { money, date } = useFormats();
  const form = useSubmit();
  // Lien signé demandé au clic : il expire en cinq minutes.
  const download = (id: string) =>
    form.submit(async () => {
      const { url } = await api<{ url: string }>(`invoices/${id}/link`, { body: {}, csrf });
      window.location.assign(`/api${url}`);
    })();

  return (
    <div className="flex flex-col gap-3">
      <FormError message={form.error} />
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {invoices.map((invoice) => (
          <li
            key={invoice.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-4"
          >
            <div className="min-w-0">
              <p className="m-0 font-semibold break-words">
                {t(`invoice.type.${invoice.type}`)} {invoice.number}
              </p>
              <p className="m-0 text-sm text-muted">{date(invoice.issuedAt)}</p>
              {withOrder && (
                <Link
                  href={pathFor(locale, `commandes/${invoice.orderId}`)}
                  className="inline-flex min-h-11 items-center text-sm text-ink underline"
                >
                  {t('invoices.ofOrder', { number: invoice.orderNumber })}
                </Link>
              )}
            </div>
            <p className="m-0 font-semibold tabular-nums">
              {money(invoice.totalMinor, invoice.currency)}
            </p>
            <Button
              variant="secondary"
              iconStart={<Download className="size-4" />}
              onClick={() => download(invoice.id)}
              disabled={form.pending}
              aria-label={t('invoices.downloadOne', { number: invoice.number })}
            >
              {t('invoices.download')}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
