'use client';

import { useI18n } from '@fanours/i18n';
import { Button, Checkbox, Input, Select, StatusPill, Table, Textarea } from '@fanours/ui';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useCountries } from '@/lib/countries';
import { pathFor } from '@/lib/locale';
import { useFormats, useResource } from '@/lib/shop';
import { Failed, Loading } from '../shop/states';
import { ConfirmAction, Empty, PageTitle, Section, cardClass, linkClass } from './common';
import { useStaff } from './context';
import { Feedback, useSave } from './form';
import { toMinor } from './money';

type Status =
  | 'submitted'
  | 'closed'
  | 'sent'
  | 'negotiating'
  | 'expired'
  | 'rejected'
  | 'converted';

interface Row {
  readonly id: string;
  readonly number: string;
  readonly status: Status;
  readonly country: string;
  readonly createdAt: string;
  readonly items: number;
}

export function QuotesAdminPage() {
  const { locale, t } = useI18n();
  const { date } = useFormats();
  const { name } = useCountries();
  const found = useResource<Row[]>('admin/quote-requests');
  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={t('bo.nav.quotes')} />
      {found.code ? (
        <Failed code={found.code} onRetry={found.reload} />
      ) : (
        <Table
          caption={t('bo.nav.quotes')}
          loading={!found.data}
          rows={found.data ?? []}
          getRowKey={(row) => row.id}
          empty={<Empty />}
          columns={[
            {
              key: 'number',
              header: t('bo.quotes.number'),
              render: (row) => (
                <Link href={pathFor(locale, `admin/devis/${row.id}`)} className={linkClass}>
                  {row.number}
                </Link>
              ),
            },
            { key: 'country', header: t('bo.col.country'), render: (row) => name(row.country) },
            { key: 'items', header: t('bo.quotes.items'), align: 'end', render: (r) => r.items },
            {
              key: 'status',
              header: t('bo.col.status'),
              render: (row) => t(`quote.status.${row.status}`),
            },
            { key: 'date', header: t('bo.col.date'), render: (row) => date(row.createdAt) },
          ]}
        />
      )}
    </div>
  );
}

interface Detail {
  readonly number: string;
  readonly status: Status;
  readonly country: string;
  readonly currency: string;
  readonly note: string | null;
  readonly requested: readonly {
    variantId: string;
    sku: string;
    name: string;
    quantity: number;
  }[];
  readonly revisions: readonly {
    revisionNo: number;
    sent: boolean;
    validUntil: string;
    reason: string;
    currency: string;
    totalMinor: number;
  }[];
  readonly messages: readonly {
    body: string;
    fromTeam: boolean;
    internal: boolean;
    at: string;
  }[];
}

export function QuoteAdminPage({ id }: { readonly id: string }) {
  const { t } = useI18n();
  const { money, date } = useFormats();
  const { name } = useCountries();
  const { can, csrfToken } = useStaff();
  const path = `admin/quote-requests/${encodeURIComponent(id)}`;
  const found = useResource<Detail>(path);
  if (found.code) return <Failed code={found.code} onRetry={found.reload} />;
  if (!found.data) return <Loading />;
  const quote = found.data;
  const writes = can('order:create');
  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <PageTitle title={quote.number}>
        <p className="m-0 text-muted">
          {t(`quote.status.${quote.status}`)} · {name(quote.country)}
        </p>
      </PageTitle>
      <Section title={t('bo.quotes.requested')}>
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {quote.requested.map((line) => (
            <li key={line.variantId} className="break-words">
              {line.quantity} × {line.name} ({line.sku})
            </li>
          ))}
        </ul>
        {quote.note && <p className="m-0 text-sm break-words">{quote.note}</p>}
      </Section>
      <Section title={t('bo.quotes.revisions')}>
        {quote.revisions.length === 0 && <p className="m-0 text-muted">{t('bo.none')}</p>}
        <p className="m-0 text-sm text-muted">{t('bo.quotes.sendHint')}</p>
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {quote.revisions.map((revision) => (
            <li key={revision.revisionNo} className={cardClass}>
              <div>
                <StatusPill
                  tone={revision.sent ? 'success' : 'warning'}
                  label={t(revision.sent ? 'bo.quotes.sent' : 'bo.quotes.unsent')}
                />
              </div>
              <p className="m-0 font-semibold">
                {t('bo.quotes.revision', { number: revision.revisionNo })} ·{' '}
                {money(revision.totalMinor, revision.currency)}
              </p>
              <p className="m-0 text-sm break-words text-muted">
                {revision.reason} · {date(revision.validUntil)}
              </p>
              {writes && !revision.sent && (
                <div>
                  <ConfirmAction
                    variant="primary"
                    label={t('bo.quotes.sendRevision', { number: revision.revisionNo })}
                    onConfirm={async () => {
                      await api(`${path}/revisions/${revision.revisionNo}/send`, {
                        body: {},
                        csrf: csrfToken,
                      });
                      found.reload();
                    }}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      </Section>
      {writes && <Draft path={path} quote={quote} onDone={found.reload} />}
      <Section title={t('bo.messages')}>
        <Thread
          messages={quote.messages.map((m) => ({
            body: m.body,
            at: m.at,
            internal: m.internal,
            fromTeam: m.fromTeam,
          }))}
        />
        {writes && <Reply path={`${path}/messages`} onDone={found.reload} />}
      </Section>
    </div>
  );
}

export function Thread({
  messages,
}: {
  readonly messages: readonly { body: string; at: string; internal: boolean; fromTeam: boolean }[];
}) {
  const { t } = useI18n();
  const { date } = useFormats();
  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0">
      {messages.map((message) => (
        <li key={`${message.at}-${message.body}`}>
          <p className="m-0 text-sm text-muted">
            {t(message.fromTeam ? 'bo.message.team' : 'bo.message.buyer')} · {date(message.at)}
            {message.internal ? ` · ${t('bo.message.internal')}` : ''}
          </p>
          <p className="m-0 break-words">{message.body}</p>
        </li>
      ))}
    </ul>
  );
}

export function Reply({ path, onDone }: { readonly path: string; readonly onDone: () => void }) {
  const { t } = useI18n();
  const { csrfToken } = useStaff();
  const [body, setBody] = useState('');
  const [internal, setInternal] = useState(false);
  const form = useSave();
  return (
    <form
      noValidate
      className="flex flex-col gap-3"
      onSubmit={form.submit(async () => {
        await api(path, { body: { body: body.trim(), internal }, csrf: csrfToken });
        setBody('');
        onDone();
      })}
    >
      <Textarea
        rows={3}
        maxLength={2000}
        label={t('bo.message')}
        placeholder={t('bo.message.placeholder')}
        value={body}
        onChange={setBody}
      />
      <Checkbox label={t('bo.message.internal')} checked={internal} onChange={setInternal} />
      <Button
        type="submit"
        variant="secondary"
        className="self-start"
        disabled={form.pending || !body.trim()}
      >
        {t('bo.send')}
      </Button>
      <Feedback error={form.error} />
    </form>
  );
}

function Draft({
  path,
  quote,
  onDone,
}: {
  readonly path: string;
  readonly quote: Detail;
  readonly onDone: () => void;
}) {
  const { t } = useI18n();
  const { csrfToken } = useStaff();
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [values, setValues] = useState({
    shipping: '',
    terms: '',
    min: '',
    max: '',
    valid: '',
    reason: '',
  });
  const [incoterm, setIncoterm] = useState('DAP');
  const form = useSave();
  const set = (key: keyof typeof values) => (value: string) =>
    setValues((current) => ({ ...current, [key]: value }));
  const complete =
    Object.values(values).every((value) => value.trim()) &&
    quote.requested.every((line) => prices[line.variantId]);
  return (
    <Section title={t('bo.quotes.draft')}>
      <form
        noValidate
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={form.submit(async () => {
          await api(`${path}/revisions`, {
            body: {
              lines: quote.requested.map((line) => ({
                variantId: line.variantId,
                quantity: line.quantity,
                unitAmountMinor: toMinor(prices[line.variantId]!, quote.currency),
              })),
              shippingMinor: toMinor(values.shipping, quote.currency),
              incoterm,
              paymentTerms: values.terms.trim(),
              minDays: Number(values.min),
              maxDays: Number(values.max),
              validUntil: new Date(`${values.valid}T23:59:59Z`).toISOString(),
              reason: values.reason.trim(),
            },
            csrf: csrfToken,
          });
          onDone();
        })}
      >
        {quote.requested.map((line) => (
          <Input
            key={line.variantId}
            inputMode="decimal"
            label={t('bo.quotes.unit', { sku: line.sku, currency: quote.currency })}
            placeholder={t('bo.quotes.price.placeholder')}
            value={prices[line.variantId] ?? ''}
            onChange={(value) => setPrices((current) => ({ ...current, [line.variantId]: value }))}
          />
        ))}
        {(
          [
            ['shipping', 'bo.quotes.shipping', 'bo.quotes.price.placeholder'],
            ['terms', 'bo.quotes.terms', 'bo.quotes.terms.placeholder'],
            ['min', 'bo.quotes.min', 'bo.quotes.days.placeholder'],
            ['max', 'bo.quotes.max', 'bo.quotes.days.placeholder'],
            ['valid', 'bo.quotes.valid', 'bo.date.placeholder'],
            ['reason', 'bo.quotes.reason', 'bo.quotes.reason.placeholder'],
          ] as const
        ).map(([key, label, placeholder]) => (
          <Input
            key={key}
            maxLength={500}
            label={t(label)}
            placeholder={t(placeholder)}
            value={values[key]}
            onChange={set(key)}
          />
        ))}
        <Select
          emptyLabel={t('common.noOptions')}
          label={t('bo.quotes.incoterm')}
          placeholder={t('admin.rules.field.choose')}
          value={incoterm}
          onChange={setIncoterm}
          options={['DAP', 'DDP'].map((value) => ({ value, label: value }))}
        />
        <div className="flex flex-col gap-2 sm:col-span-2">
          <Button type="submit" className="self-start" disabled={form.pending || !complete}>
            {t('bo.quotes.draft')}
          </Button>
          <Feedback error={form.error} saved={form.saved} />
        </div>
      </form>
    </Section>
  );
}
