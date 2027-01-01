'use client';

import { useI18n } from '@fanours/i18n';
import { StatusPill, cardClass } from '@fanours/ui';
import { FileText } from 'lucide-react';
import Link from 'next/link';
import { useCountries } from '@/lib/countries';
import { pathFor } from '@/lib/locale';
import { useSession } from '@/lib/session';
import { useFormats, useResource } from '@/lib/shop';
import type { QuoteRequest } from '@/lib/shop-types';
import { Failed, Loading } from '../shop/states';
import { LinkState } from './link-state';
import { PageTitle } from '../shared/page-title';

export function QuotesPage() {
  const { locale, t } = useI18n();
  const { date } = useFormats();
  const { name } = useCountries();
  const { session, failed, retry } = useSession((found) => found.state === 'authenticated');
  const quotes = useResource<{ requests: QuoteRequest[] }>(session ? 'quote-requests' : null);

  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <PageTitle title={t('quotes.title')} />
      {failed || quotes.code ? (
        <Failed code={quotes.code ?? 'network'} onRetry={quotes.code ? quotes.reload : retry} />
      ) : !quotes.data ? (
        <Loading />
      ) : quotes.data.requests.length === 0 ? (
        <LinkState
          variant="empty"
          headingLevel="h2"
          title={t('quotes.empty.title')}
          description={t('quotes.empty.description')}
          icon={<FileText className="size-6" />}
          href={pathFor(locale, 'catalogue')}
          label={t('cart.empty.action')}
        />
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {quotes.data.requests.map((request) => (
            <li
              key={request.id}
              className={`${cardClass} flex flex-wrap items-center justify-between gap-3`}
            >
              <div className="min-w-0">
                <h2 className="m-0 text-base">
                  <Link
                    href={pathFor(locale, `devis/${request.id}`)}
                    className="inline-flex min-h-11 items-center text-ink underline"
                  >
                    {request.number}
                  </Link>
                </h2>
                <p className="m-0 text-sm text-muted">
                  {date(request.createdAt)} · {name(request.country)} ·{' '}
                  {t('quotes.items', { count: request.items })}
                </p>
              </div>
              <StatusPill tone="neutral" label={t(`quote.status.${request.status}`)} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
