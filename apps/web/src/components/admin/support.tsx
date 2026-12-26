'use client';

import { PRIORITIES, SUPPORT_TEAMS, type Priority, type SupportTeam } from '@fanours/domain';
import { createTranslator, isLocale, useI18n, type MessageKey } from '@fanours/i18n';
import { Button, Checkbox, Input, Select, StatusPill, Textarea } from '@fanours/ui';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '@/lib/api';
import { pathFor } from '@/lib/locale';
import { query, useFormats, useResource } from '@/lib/shop';
import { Failed, Loading } from '../shop/states';
import { ConfirmAction, Empty, PageTitle, Section, cardClass } from './common';
import { useStaff } from './context';
import { Feedback, useSave } from './form';
import { toMinor } from './money';

type Status = 'open' | 'escalated' | 'closed';
interface Ticket {
  readonly id: string;
  readonly source: 'order' | 'contact' | 'account_deletion';
  readonly category: string;
  readonly status: Status;
  readonly team: SupportTeam | null;
  readonly priority: Priority;
  readonly subject: string | null;
  readonly email: string;
  readonly locale: string;
  readonly assigned: 'me' | 'other' | 'nobody';
  readonly orderNumber: string | null;
  readonly accountId: string | null;
  readonly sla: { readonly dueAt: string; readonly state: 'ok' | 'warning' | 'breached' };
}
interface Detail extends Ticket {
  readonly closingReason: string | null;
  readonly refundRequestedMinor: number | null;
  readonly messages: readonly {
    fromCustomer: boolean;
    internal: boolean;
    body: string;
    at: string;
  }[];
  readonly order: {
    readonly currency: string;
    readonly refundableMinor: number;
    readonly shipments: readonly { carrier: string; trackingNumber: string; status: string }[];
  } | null;
}

const STATUSES = ['open', 'escalated', 'closed'] as const;
const SLA_TONE = { ok: 'success', warning: 'warning', breached: 'error' } as const;
const subjectOf = (ticket: Ticket, t: (key: MessageKey) => string) =>
  ticket.subject ?? `${t(`aftersales.category.${ticket.category}` as MessageKey)}`;

export function SupportPage() {
  const { t } = useI18n();
  const [status, setStatus] = useState('open');
  const [priority, setPriority] = useState('all');
  const [mine, setMine] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string>();
  const found = useResource<{ tickets: Ticket[] }>(
    `admin/support/tickets?${query({
      status: status === 'all' ? undefined : status,
      priority: priority === 'all' ? undefined : priority,
      mine: mine ? 'true' : undefined,
      q: search.trim(),
      page: String(page),
    })}`,
  );
  const filter = (apply: () => void) => {
    apply();
    setPage(1);
  };
  const all = { value: 'all', label: t('support.filter.all') };

  return (
    <div className="flex flex-col gap-8">
      <PageTitle title={t('bo.nav.support')} />
      <div className="grid gap-3 sm:grid-cols-3">
        <Input
          type="search"
          maxLength={100}
          label={t('admin.filter.search')}
          placeholder={t('support.filter.search.placeholder')}
          value={search}
          onChange={(value) => filter(() => setSearch(value))}
        />
        <Select
          label={t('support.filter.status')}
          placeholder={t('support.filter.status')}
          emptyLabel={t('common.noOptions')}
          value={status}
          onChange={(value) => filter(() => setStatus(value))}
          options={[
            all,
            ...STATUSES.map((value) => ({ value, label: t(`support.status.${value}`) })),
          ]}
        />
        <Select
          label={t('support.filter.priority')}
          placeholder={t('support.filter.priority')}
          emptyLabel={t('common.noOptions')}
          value={priority}
          onChange={(value) => filter(() => setPriority(value))}
          options={[
            all,
            ...PRIORITIES.map((value) => ({ value, label: t(`support.priority.${value}`) })),
          ]}
        />
        <Checkbox
          label={t('support.filter.mine')}
          checked={mine}
          onChange={(value) => filter(() => setMine(value))}
        />
      </div>
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-3">
          {found.code ? (
            <Failed code={found.code} onRetry={found.reload} />
          ) : !found.data ? (
            <Loading />
          ) : found.data.tickets.length === 0 ? (
            <Empty />
          ) : (
            <ul className="m-0 flex list-none flex-col gap-3 p-0">
              {found.data.tickets.map((ticket) => (
                <li key={ticket.id} className={cardClass}>
                  <div className="flex flex-wrap gap-2">
                    <StatusPill
                      tone={ticket.status === 'closed' ? 'success' : 'info'}
                      label={t(`support.status.${ticket.status}`)}
                    />
                    <StatusPill
                      tone={SLA_TONE[ticket.sla.state]}
                      label={t(`support.sla.${ticket.sla.state}`)}
                    />
                  </div>
                  <p className="m-0 font-semibold break-words">{subjectOf(ticket, t)}</p>
                  <p className="m-0 text-sm break-all text-muted">
                    {ticket.email}
                    {ticket.orderNumber ? ` · ${ticket.orderNumber}` : ''}
                  </p>
                  <p className="m-0 text-sm">
                    {t(`support.source.${ticket.source}`)} ·{' '}
                    {t(`support.priority.${ticket.priority}`)} ·{' '}
                    {t(`support.assigned.${ticket.assigned}`)}
                  </p>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="self-start"
                    aria-expanded={open === ticket.id}
                    onClick={() => setOpen(ticket.id)}
                  >
                    {t('support.open', { subject: subjectOf(ticket, t) })}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex gap-2">
            {page > 1 && (
              <Button variant="secondary" size="sm" onClick={() => setPage(page - 1)}>
                {t('bo.previous')}
              </Button>
            )}
            {(found.data?.tickets.length ?? 0) >= 30 && (
              <Button variant="secondary" size="sm" onClick={() => setPage(page + 1)}>
                {t('bo.more')}
              </Button>
            )}
          </div>
        </div>
        {open && <Conversation key={open} id={open} onChanged={found.reload} />}
      </div>
    </div>
  );
}

function Conversation({ id, onChanged }: { readonly id: string; readonly onChanged: () => void }) {
  const found = useResource<Detail>(`admin/support/tickets/${id}`);
  if (found.code) return <Failed code={found.code} onRetry={found.reload} />;
  if (!found.data) return <Loading />;
  return (
    <Thread
      ticket={found.data}
      onChanged={() => {
        found.reload();
        onChanged();
      }}
    />
  );
}

function Thread({
  ticket,
  onChanged,
}: {
  readonly ticket: Detail;
  readonly onChanged: () => void;
}) {
  const { locale, t } = useI18n();
  const { date, money } = useFormats();
  const { can, csrfToken } = useStaff();
  const post = (step: string, body: unknown) =>
    api(`admin/support/tickets/${ticket.id}/${step}`, { body, csrf: csrfToken });

  return (
    <Section title={subjectOf(ticket, t)}>
      <p className="m-0 text-sm">{t('support.sla.due', { date: date(ticket.sla.dueAt) })}</p>
      {ticket.accountId && can('business_account:read') && (
        <p className="m-0 text-sm">
          <Link href={pathFor(locale, `admin/acheteurs/${ticket.accountId}`)} className="underline">
            {t('support.account')}
          </Link>
        </p>
      )}
      {ticket.order?.shipments.map((sent) => (
        <p key={sent.trackingNumber} className="m-0 text-sm break-all">
          {sent.carrier} {sent.trackingNumber}
        </p>
      ))}
      {ticket.refundRequestedMinor !== null && ticket.order && (
        <p className="m-0 font-semibold">
          {t('support.refund.requested', {
            amount: money(ticket.refundRequestedMinor, ticket.order.currency),
          })}
        </p>
      )}
      <ol className="m-0 flex list-none flex-col gap-3 p-0">
        {ticket.messages.map((message) => (
          <li
            key={message.at}
            className={`flex flex-col gap-1 rounded-2xl border border-line p-4 ${message.internal ? 'bg-surface-secondary' : 'bg-surface'}`}
          >
            <p className="m-0 text-sm font-semibold">
              {message.internal
                ? t('support.internal')
                : t(message.fromCustomer ? 'support.fromCustomer' : 'support.fromTeam')}
            </p>
            <p className="m-0 break-words whitespace-pre-line">{message.body}</p>
            <p className="m-0 text-sm text-muted">{date(message.at)}</p>
          </li>
        ))}
      </ol>
      {ticket.closingReason && <p className="m-0 break-words">{ticket.closingReason}</p>}
      {can('support_ticket:update') && (
        <>
          <Assignment ticket={ticket} post={post} onChanged={onChanged} />
          <Answer ticket={ticket} post={post} onChanged={onChanged} />
          {ticket.status !== 'closed' && <Closing post={post} onChanged={onChanged} />}
          {ticket.order &&
            ticket.status !== 'closed' &&
            ticket.refundRequestedMinor === null &&
            ticket.order.refundableMinor > 0 && (
              <RefundAsk order={ticket.order} post={post} onChanged={onChanged} />
            )}
        </>
      )}
    </Section>
  );
}

interface Step {
  readonly post: (step: string, body: unknown) => Promise<unknown>;
  readonly onChanged: () => void;
}

function Assignment({ ticket, post, onChanged }: Step & { readonly ticket: Detail }) {
  const { t } = useI18n();
  const [mine, setMine] = useState(ticket.assigned === 'me');
  const [priority, setPriority] = useState<string>(ticket.priority);
  const form = useSave();
  return (
    <form
      noValidate
      className="flex flex-col gap-3"
      onSubmit={form.submit(async () => {
        await post('assign', { mine, priority });
        onChanged();
      })}
    >
      <Checkbox label={t('support.take')} checked={mine} onChange={setMine} />
      <Select
        label={t('support.filter.priority')}
        placeholder={t('support.filter.priority')}
        emptyLabel={t('common.noOptions')}
        value={priority}
        onChange={setPriority}
        options={PRIORITIES.map((value) => ({ value, label: t(`support.priority.${value}`) }))}
      />
      <Button type="submit" variant="secondary" className="self-start" disabled={form.pending}>
        {t('support.apply')}
      </Button>
      <Feedback error={form.error} saved={form.saved} />
    </form>
  );
}

function Answer({ ticket, post, onChanged }: Step & { readonly ticket: Detail }) {
  const { t } = useI18n();
  const [body, setBody] = useState('');
  const [internal, setInternal] = useState(false);
  const form = useSave();
  // La réponse type part dans la langue du client, puis se relit avant envoi.
  const customer = createTranslator(isLocale(ticket.locale) ? ticket.locale : 'fr-FR');
  const orderNumber = ticket.orderNumber;
  const trackingNumber = ticket.order?.shipments[0]?.trackingNumber;
  const macros = [
    'received' as const,
    ...(orderNumber ? ['order' as const] : []),
    ...(orderNumber && trackingNumber ? ['tracking' as const] : []),
  ];
  return (
    <form
      noValidate
      className="flex flex-col gap-3"
      onSubmit={form.submit(async () => {
        await post('replies', { body: body.trim(), internal });
        setBody('');
        onChanged();
      })}
    >
      <Select
        label={t('support.macro')}
        placeholder={t('support.macro.placeholder')}
        emptyLabel={t('common.noOptions')}
        value=""
        onChange={(macro) =>
          setBody(
            customer(`support.macro.${macro}.body` as MessageKey, {
              orderNumber: orderNumber ?? '',
              trackingNumber: trackingNumber ?? '',
            }),
          )
        }
        options={macros.map((value) => ({ value, label: t(`support.macro.${value}`) }))}
      />
      <Textarea
        rows={4}
        maxLength={2000}
        label={t('support.reply')}
        placeholder={t('support.reply.placeholder')}
        value={body}
        onChange={setBody}
      />
      <Checkbox label={t('support.internal')} checked={internal} onChange={setInternal} />
      <Button type="submit" className="self-start" disabled={form.pending || !body.trim()}>
        {t(internal ? 'support.reply.note' : 'support.reply.send')}
      </Button>
      <Feedback error={form.error} />
    </form>
  );
}

function Closing({ post, onChanged }: Step) {
  const { t } = useI18n();
  const [team, setTeam] = useState('');
  const [reason, setReason] = useState('');
  return (
    <div className="flex flex-col gap-3">
      <Select
        label={t('bo.disputes.team')}
        placeholder={t('bo.disputes.team.placeholder')}
        emptyLabel={t('common.noOptions')}
        value={team}
        onChange={setTeam}
        options={SUPPORT_TEAMS.map((value) => ({ value, label: t(`bo.disputes.team.${value}`) }))}
      />
      {team && (
        <div>
          <ConfirmAction
            label={t('bo.disputes.escalate')}
            onConfirm={async () => {
              await post('escalate', { team });
              setTeam('');
              onChanged();
            }}
          />
        </div>
      )}
      <Input
        maxLength={1000}
        label={t('bo.disputes.closeReason')}
        placeholder={t('bo.disputes.closeReason.placeholder')}
        value={reason}
        onChange={setReason}
      />
      {reason.trim().length >= 3 && (
        <div>
          <ConfirmAction
            label={t('bo.disputes.close')}
            onConfirm={async () => {
              await post('close', { reason: reason.trim() });
              onChanged();
            }}
          />
        </div>
      )}
    </div>
  );
}

function RefundAsk({
  order,
  post,
  onChanged,
}: Step & { readonly order: NonNullable<Detail['order']> }) {
  const { t } = useI18n();
  const { money } = useFormats();
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const form = useSave();
  return (
    <form
      noValidate
      aria-label={t('support.refund')}
      className="flex flex-col gap-3"
      onSubmit={form.submit(async () => {
        await post('refund-requests', {
          amountMinor: toMinor(amount, order.currency),
          reason: reason.trim(),
        });
        onChanged();
      })}
    >
      <p className="m-0 text-sm text-muted">
        {t('support.refund.hint', { amount: money(order.refundableMinor, order.currency) })}
      </p>
      <Input
        inputMode="decimal"
        label={t('support.refund.amount')}
        placeholder={t('support.refund.amount.placeholder')}
        value={amount}
        onChange={setAmount}
      />
      <Input
        maxLength={500}
        label={t('support.refund.reason')}
        placeholder={t('support.refund.reason.placeholder')}
        value={reason}
        onChange={setReason}
      />
      <Button
        type="submit"
        variant="secondary"
        className="self-start"
        disabled={form.pending || !amount || reason.trim().length < 3}
      >
        {t('support.refund')}
      </Button>
      <Feedback error={form.error} />
    </form>
  );
}
