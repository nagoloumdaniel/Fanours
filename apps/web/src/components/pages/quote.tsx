'use client';

import { useI18n } from '@fanours/i18n';
import {
  Button,
  Checkbox,
  QuoteRevisionDiff,
  StatusPill,
  Textarea,
  buttonClass,
} from '@fanours/ui';
import { FileText } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useCountries } from '@/lib/countries';
import { useSubmit } from '@/lib/forms';
import { pathFor } from '@/lib/locale';
import { useSession } from '@/lib/session';
import { useFormats, useResource } from '@/lib/shop';
import type { QuoteDetail, QuoteOffer, QuoteStatus } from '@/lib/shop-types';
import { FormError } from '../auth/parts';
import { Failed, Loading } from '../shop/states';
import { Totals } from '../shop/totals';
import { LinkState } from './link-state';

const TONE: Record<QuoteStatus, 'neutral' | 'warning' | 'success' | 'error'> = {
  submitted: 'neutral',
  sent: 'warning',
  negotiating: 'warning',
  expired: 'error',
  rejected: 'error',
  converted: 'success',
  closed: 'neutral',
};
const WRITABLE: readonly QuoteStatus[] = ['submitted', 'sent', 'negotiating', 'expired'];

export function QuotePage({ id }: { readonly id: string }) {
  const { locale, t } = useI18n();
  const { date } = useFormats();
  const { name } = useCountries();
  const { session, failed, retry } = useSession((found) => found.state === 'authenticated');
  const found = useResource<QuoteDetail>(
    session ? `quote-requests/${encodeURIComponent(id)}` : null,
  );
  const quote = found.data;

  if (found.code === 'not_found' || found.code === 'validation_failed') {
    return (
      <LinkState
        variant="unavailable"
        title={t('quote.missing.title')}
        description={t('error.not_found')}
        icon={<FileText className="size-6" />}
        href={pathFor(locale, 'commandes')}
        label={t('orders.title')}
      />
    );
  }
  if (failed || found.code) {
    return <Failed code={found.code ?? 'network'} onRetry={found.code ? found.reload : retry} />;
  }
  if (!session || !quote) return <Loading />;
  const [latest, ...older] = quote.revisions;

  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <Link
        href={pathFor(locale, 'devis')}
        className={buttonClass('secondary', 'md', 'self-start')}
      >
        {t('quotes.title')}
      </Link>
      <header className="flex flex-col gap-2">
        <h1 className="m-0 text-3xl break-words">
          {t('quote.page.title')} {quote.number}
        </h1>
        <p className="m-0 text-sm text-muted">
          {date(quote.createdAt)} · {name(quote.country)}
        </p>
        <div>
          <StatusPill tone={TONE[quote.status]} label={t(`quote.status.${quote.status}`)} />
        </div>
      </header>

      <section aria-labelledby="requested-title" className="flex flex-col gap-2">
        <h2 id="requested-title" className="m-0 text-lg">
          {t('quote.requested')}
        </h2>
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {quote.requested.map((line) => (
            <li key={line.variantId} className="break-words">
              {line.quantity} × {line.name}
            </li>
          ))}
        </ul>
        {quote.note && <p className="m-0 text-sm text-muted break-words">{quote.note}</p>}
      </section>

      {latest ? (
        <section aria-labelledby="offer-title" className="flex flex-col gap-4">
          <h2 id="offer-title" className="m-0 text-xl">
            {t('quote.offer', { number: latest.revisionNo })}
          </h2>
          <Offer offer={latest} />
          {older[0] && <Changes previous={older[0]} current={latest} />}
          {older.length > 0 && (
            <details className="rounded-2xl border border-line bg-surface p-4">
              <summary className="min-h-11 cursor-pointer py-2 font-semibold">
                {t('quote.history')}
              </summary>
              <div className="flex flex-col gap-6">
                {older.map((offer) => (
                  <div key={offer.revisionNo} className="flex flex-col gap-3">
                    <h3 className="m-0 text-base">
                      {t('quote.offer', { number: offer.revisionNo })}
                    </h3>
                    <Offer offer={offer} />
                  </div>
                ))}
              </div>
            </details>
          )}
        </section>
      ) : (
        <p className="m-0 rounded-md bg-surface-secondary px-3 py-2 text-sm">
          {t('quote.waiting')}
        </p>
      )}

      {(quote.status === 'sent' || quote.status === 'negotiating') && latest && (
        <>
          <Accept
            key={latest.revisionNo}
            id={quote.id}
            offer={latest}
            csrf={session.csrfToken}
            onStale={found.reload}
          />
          <Reject id={quote.id} csrf={session.csrfToken} onDone={found.reload} />
        </>
      )}
      {quote.orderId && (
        <Link
          href={pathFor(locale, `commandes/${quote.orderId}`)}
          className={buttonClass('primary', 'md', 'self-start')}
        >
          {t('quote.order')}
        </Link>
      )}

      <Messages quote={quote} csrf={session.csrfToken} onSent={found.reload} />
    </div>
  );
}

function Offer({ offer }: { readonly offer: QuoteOffer }) {
  const { t } = useI18n();
  const { money, date } = useFormats();
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 text-sm text-muted break-words">{offer.reason}</p>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {offer.lines.map((line) => (
          <li key={line.variantId} className="flex flex-wrap justify-between gap-3">
            <div className="min-w-0">
              <p className="m-0 font-semibold break-words">{line.name}</p>
              <p className="m-0 text-sm text-muted">
                {line.quantity} × {money(line.unitAmountMinor, offer.currency)} · {line.sku}
              </p>
            </div>
            <p className="m-0 tabular-nums">{money(line.totalAmountMinor, offer.currency)}</p>
          </li>
        ))}
      </ul>
      <Totals
        currency={offer.currency}
        totalMinor={offer.totalMinor}
        rows={[
          { label: 'cart.subtotal', amountMinor: offer.subtotalMinor },
          { label: 'checkout.shippingCost', amountMinor: offer.shippingMinor },
          ...(offer.chargesCollectedMinor > 0
            ? [{ label: 'checkout.charges' as const, amountMinor: offer.chargesCollectedMinor }]
            : []),
        ]}
      />
      <p className="m-0 text-sm">
        {offer.incoterm} · {t('checkout.delivery', { min: offer.minDays, max: offer.maxDays })}
      </p>
      <p className="m-0 text-sm break-words">
        {t('quote.paymentTerms')} : {offer.paymentTerms}
      </p>
      {offer.dueOnDeliveryMinor > 0 && (
        <p className="m-0 text-sm">
          {t('checkout.dueOnDelivery', {
            amount: money(offer.dueOnDeliveryMinor, offer.currency),
          })}
        </p>
      )}
      {offer.incoterm === 'DAP' && offer.dueOnDeliveryMinor === 0 && (
        <p className="m-0 text-sm">{t('quote.chargesUnknown')}</p>
      )}
      {offer.documents.length > 0 && (
        <p className="m-0 text-sm text-muted">
          {t('import.documents')} : {offer.documents.join(', ')}
        </p>
      )}
      {offer.warnings.map((warning) => (
        <p key={warning} className="m-0 text-sm text-muted break-words">
          {warning}
        </p>
      ))}
      <p className="m-0 text-sm font-semibold">
        {t('quote.validUntil', { date: date(offer.validUntil) })}
      </p>
    </div>
  );
}

function Changes({
  previous,
  current,
}: {
  readonly previous: QuoteOffer;
  readonly current: QuoteOffer;
}) {
  const { t } = useI18n();
  const { money } = useFormats();
  return (
    <QuoteRevisionDiff
      previous={previous}
      current={current}
      formatMoney={(amount) => money(amount, current.currency)}
      labels={{
        title: t('quote.diff.title', { number: previous.revisionNo }),
        total: t('quote.diff.total'),
        absent: t('quote.diff.absent'),
        unchanged: t('quote.diff.unchanged'),
      }}
    />
  );
}

function Accept({
  id,
  offer,
  csrf,
  onStale,
}: {
  readonly id: string;
  readonly offer: QuoteOffer;
  readonly csrf: string;
  readonly onStale: () => void;
}) {
  const { locale, t } = useI18n();
  const router = useRouter();
  const [terms, setTerms] = useState(false);
  const [charges, setCharges] = useState(false);
  const [asked, setAsked] = useState(false);
  const form = useSubmit({ conflict: 'quote.accept.conflict' });
  const needsCharges = offer.incoterm === 'DAP';
  const complete = terms && (!needsCharges || charges);
  const accept = form.submit(async () => {
    setAsked(true);
    if (!complete) return;
    try {
      const order = await api<{ id: string }>(`quote-requests/${id}/accept`, {
        body: {
          revisionNo: offer.revisionNo,
          acceptTerms: true,
          acknowledgeDeliveryCharges: charges,
        },
        csrf,
      });
      router.push(pathFor(locale, `commandes/${order.id}`));
    } catch (error) {
      onStale();
      throw error;
    }
  });

  return (
    <form noValidate onSubmit={accept} className="flex flex-col gap-3">
      <Checkbox label={t('quote.accept.terms')} checked={terms} onChange={setTerms} />
      {needsCharges && (
        <Checkbox label={t('quote.accept.charges')} checked={charges} onChange={setCharges} />
      )}
      {asked && !complete && <FormError message={t('quote.accept.required')} />}
      <FormError message={form.error} />
      <Button
        type="submit"
        size="lg"
        className="self-start"
        disabled={form.pending}
        aria-busy={form.pending || undefined}
      >
        {t('quote.accept.submit')}
      </Button>
    </form>
  );
}

function Reject({
  id,
  csrf,
  onDone,
}: {
  readonly id: string;
  readonly csrf: string;
  readonly onDone: () => void;
}) {
  const { t } = useI18n();
  const [asked, setAsked] = useState(false);
  const form = useSubmit();
  const reject = form.submit(async () => {
    await api(`quote-requests/${id}/reject`, { body: {}, csrf });
    onDone();
  });
  return (
    <div className="flex flex-col gap-2">
      {asked && <p className="m-0 text-sm">{t('quote.reject.confirm')}</p>}
      <Button
        variant="secondary"
        size="sm"
        className="self-start"
        disabled={form.pending}
        aria-busy={form.pending || undefined}
        onClick={() => (asked ? reject() : setAsked(true))}
      >
        {t(asked ? 'quote.reject.yes' : 'quote.reject')}
      </Button>
      <FormError message={form.error} />
    </div>
  );
}

function Messages({
  quote,
  csrf,
  onSent,
}: {
  readonly quote: QuoteDetail;
  readonly csrf: string;
  readonly onSent: () => void;
}) {
  const { t } = useI18n();
  const { date } = useFormats();
  const [body, setBody] = useState('');
  const [missing, setMissing] = useState(false);
  const form = useSubmit();
  const send = form.submit(async () => {
    setMissing(!body.trim());
    if (!body.trim()) return;
    await api(`quote-requests/${quote.id}/messages`, { body: { body }, csrf });
    setBody('');
    onSent();
  });

  return (
    <section aria-labelledby="messages-title" className="flex flex-col gap-3">
      <h2 id="messages-title" className="m-0 text-xl">
        {t('quote.messages')}
      </h2>
      {quote.messages.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {quote.messages.map((message) => (
            <li key={message.at} className="rounded-2xl border border-line bg-surface p-4">
              <p className="m-0 text-sm text-muted">
                {t(message.fromTeam ? 'quote.message.team' : 'quote.message.you')} ·{' '}
                {date(message.at)}
              </p>
              <p className="m-0 whitespace-pre-line break-words">{message.body}</p>
            </li>
          ))}
        </ul>
      )}
      {WRITABLE.includes(quote.status) && (
        <form noValidate onSubmit={send} className="flex flex-col gap-3">
          <Textarea
            maxLength={2000}
            required
            label={t('quote.message.label')}
            placeholder={t('quote.message.placeholder')}
            value={body}
            onChange={setBody}
            {...(missing ? { error: t('auth.field.required') } : {})}
          />
          <FormError message={form.error} />
          <Button
            type="submit"
            variant="secondary"
            className="self-start"
            disabled={form.pending}
            aria-busy={form.pending || undefined}
          >
            {t('quote.message.send')}
          </Button>
        </form>
      )}
    </section>
  );
}
