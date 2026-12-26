'use client';

import { useI18n } from '@fanours/i18n';
import { Button, Table, Textarea } from '@fanours/ui';
import type { OrderStatus } from '@fanours/domain';
import Link from 'next/link';
import { useState, type FormEvent, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { useCountries } from '@/lib/countries';
import { pathFor } from '@/lib/locale';
import { useFormats, useResource } from '@/lib/shop';
import { OrderStatusPill } from '../pages/orders';
import { Failed } from '../shop/states';
import { ConfirmAction, PageTitle } from './common';
import { useStaff } from './context';
import type { OrderRow } from './orders';

interface Detail extends OrderRow {
  readonly incoterm: string;
  readonly lines: readonly {
    sku: string;
    name: string;
    quantity: number;
    unitMinor: number;
    totalMinor: number;
  }[];
  readonly events: readonly { status: OrderStatus; at: string }[];
  readonly payments: readonly { status: string; method: string; amountMinor: number; at: string }[];
  readonly confidential: {
    email: string;
    shippingAddress: readonly string[];
    billingAddress: readonly string[];
    notes: readonly { at: string; author: string; body: string }[];
  } | null;
  readonly actions: {
    transitions: readonly { id: string; to: OrderStatus }[];
    cancel: boolean;
  };
}

export function Section({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="flex min-w-0 flex-col gap-3 rounded-2xl border border-line bg-surface p-4 md:p-6"
    >
      <h2 className="m-0 text-xl">{title}</h2>
      {children}
    </section>
  );
}

export function OrderDetailPage({ id }: { readonly id: string }) {
  const { locale, t } = useI18n();
  const { money, date } = useFormats();
  const { name } = useCountries();
  const { can, csrfToken } = useStaff();
  const found = useResource<Detail>(`admin/orders/${id}`);
  const [note, setNote] = useState('');
  const [failed, setFailed] = useState(false);
  const data = found.data;

  if (found.code) return <Failed code={found.code} onRetry={found.reload} />;
  if (!data) return <p aria-busy="true">{t('common.loading')}</p>;

  const post = async (path: string, body: unknown) => {
    await api(`admin/orders/${id}/${path}`, { body, csrf: csrfToken });
    found.reload();
  };
  const addNote = async (event: FormEvent) => {
    event.preventDefault();
    setFailed(false);
    try {
      await post('notes', { body: note });
      setNote('');
    } catch {
      setFailed(true);
    }
  };
  const { confidential, actions } = data;

  return (
    <div className="flex flex-col gap-6">
      <Link href={pathFor(locale, 'admin/commandes')} className="text-sm text-link">
        {t('bo.orders.back')}
      </Link>
      <PageTitle title={data.number}>
        <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
          <OrderStatusPill status={data.status} />
          <span>{date(data.createdAt)}</span>
          <span>
            {name(data.country)} · {data.incoterm}
          </span>
          <strong className="text-ink tabular-nums">{money(data.totalMinor, data.currency)}</strong>
        </div>
      </PageTitle>

      <Section title={t('bo.orders.actions')}>
        <div className="flex flex-wrap gap-2">
          {actions.transitions.map((transition) => (
            <ConfirmAction
              key={transition.id}
              label={t('bo.orders.moveTo', {
                status: t(`order.status.${transition.to as 'pending_payment'}`),
              })}
              onConfirm={() => post('transitions', { transitionId: transition.id })}
            />
          ))}
          {actions.cancel && (
            <ConfirmAction
              label={t('bo.orders.cancel')}
              description={data.number}
              onConfirm={() => post('cancel', {})}
            />
          )}
          <Link href={pathFor(locale, `admin/expeditions/${id}`)} className="text-link underline">
            {t('bo.orders.shipment')}
          </Link>
        </div>
        {actions.transitions.length === 0 && !actions.cancel && (
          <p className="m-0 text-sm text-muted">{t('bo.orders.noAction')}</p>
        )}
      </Section>

      <Table
        caption={t('bo.orders.lines')}
        rows={data.lines}
        getRowKey={(line) => line.sku}
        columns={[
          {
            key: 'name',
            header: t('bo.orders.lines'),
            render: (line) => (
              <span className="break-words">
                {line.name} <span className="text-muted">({line.sku})</span>
              </span>
            ),
          },
          {
            key: 'qty',
            header: t('bo.orders.quantity'),
            align: 'end',
            render: (line) => line.quantity,
          },
          {
            key: 'unit',
            header: t('bo.orders.unit'),
            align: 'end',
            render: (line) => money(line.unitMinor, data.currency),
          },
          {
            key: 'total',
            header: t('bo.orders.lineTotal'),
            align: 'end',
            render: (line) => money(line.totalMinor, data.currency),
          },
        ]}
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title={t('bo.orders.history')}>
          <ol className="m-0 flex list-none flex-col gap-2 p-0">
            {data.events.map((event) => (
              <li key={`${event.status}-${event.at}`} className="flex flex-wrap gap-2 text-sm">
                <OrderStatusPill status={event.status} />
                <span className="text-muted">{date(event.at)}</span>
              </li>
            ))}
          </ol>
        </Section>
        <Section title={t('bo.orders.payments')}>
          {data.payments.length === 0 ? (
            <p className="m-0 text-sm text-muted">{t('bo.orders.noPayment')}</p>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-2 p-0 text-sm">
              {data.payments.map((p) => (
                <li key={p.at} className="break-words">
                  {money(p.amountMinor, data.currency)} · {p.method} · {p.status} · {date(p.at)}
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>

      {!confidential ? (
        <p className="m-0 text-sm text-muted">{t('bo.orders.hidden')}</p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <Section title={t('bo.orders.customer')}>
            <p className="m-0 break-all">{confidential.email}</p>
            {(
              [
                ['bo.orders.shipping', confidential.shippingAddress],
                ['bo.orders.billing', confidential.billingAddress],
              ] as const
            ).map(([label, lines]) => (
              <div key={label}>
                <h3 className="m-0 text-sm font-semibold">{t(label)}</h3>
                <p className="m-0 text-sm break-words whitespace-pre-line">{lines.join('\n')}</p>
              </div>
            ))}
          </Section>
          <Section title={t('bo.orders.notes')}>
            <p className="m-0 text-sm text-muted">{t('bo.orders.notesHint')}</p>
            {confidential.notes.length === 0 ? (
              <p className="m-0 text-sm text-muted">{t('bo.orders.noNote')}</p>
            ) : (
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {confidential.notes.map((entry) => (
                  <li key={entry.at} className="text-sm break-words">
                    <p className="m-0 whitespace-pre-line">{entry.body}</p>
                    <p className="m-0 text-muted">
                      {entry.author} · {date(entry.at)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
            {can('order:update') && (
              <form onSubmit={(event) => void addNote(event)} className="flex flex-col gap-3">
                <Textarea
                  label={t('bo.orders.noteLabel')}
                  placeholder={t('bo.orders.notePlaceholder')}
                  value={note}
                  onChange={setNote}
                  maxLength={1000}
                  {...(failed ? { error: t('bo.failed') } : {})}
                />
                <div>
                  <Button type="submit" variant="secondary" disabled={note.trim() === ''}>
                    {t('bo.orders.noteAdd')}
                  </Button>
                </div>
              </form>
            )}
          </Section>
        </div>
      )}
    </div>
  );
}
