'use client';

import {
  RETURN_TRANSITIONS,
  SUPPORT_TEAMS,
  type DisputeCategory,
  type ReturnStatus,
  type SupportTeam,
} from '@fanours/domain';
import { useI18n } from '@fanours/i18n';
import { Button, Input, Select, StatusPill } from '@fanours/ui';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '@/lib/api';
import { pathFor } from '@/lib/locale';
import { useFormats, useResource } from '@/lib/shop';
import { Failed, Loading } from '../shop/states';
import { PageTitle, Section, cardClass, linkClass } from './common';
import { useStaff } from './context';
import { Feedback, useSave } from './form';
import { Reply, Thread } from './quotes';

interface Return {
  readonly id: string;
  readonly orderId: string;
  readonly status: ReturnStatus;
  readonly reason: string;
  readonly note: string | null;
  readonly createdAt: string;
  readonly items: readonly { quantity: number }[];
}
interface Dispute {
  readonly id: string;
  readonly orderId: string;
  readonly category: DisputeCategory;
  readonly status: 'open' | 'escalated' | 'closed';
  readonly team: SupportTeam | null;
  readonly closingReason: string | null;
  readonly createdAt: string;
  readonly messages: readonly {
    body: string;
    at: string;
    internal: boolean;
    fromBuyer: boolean;
  }[];
}

export function AftersalesAdminPage() {
  const { t } = useI18n();
  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <PageTitle title={t('bo.nav.aftersales')} />
      <Returns />
      <Disputes />
    </div>
  );
}

function OrderLink({ id }: { readonly id: string }) {
  const { locale, t } = useI18n();
  return (
    <Link href={pathFor(locale, `admin/commandes/${id}`)} className={linkClass}>
      {t('bo.col.order')} {id.slice(0, 8)}
    </Link>
  );
}

function Pages<T>({
  path,
  label,
  children,
}: {
  readonly path: string;
  readonly label: string;
  readonly children: (rows: readonly T[], reload: () => void) => React.ReactNode;
}) {
  const { t } = useI18n();
  const [page, setPage] = useState(1);
  const found = useResource<T[]>(`${path}?page=${page}`);
  return (
    <Section title={label}>
      {found.code ? (
        <Failed code={found.code} onRetry={found.reload} />
      ) : !found.data ? (
        <Loading />
      ) : found.data.length === 0 ? (
        <p className="m-0 text-muted">{t('bo.none')}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {children(found.data, found.reload)}
        </ul>
      )}
      <div className="flex gap-2">
        {page > 1 && (
          <Button variant="secondary" size="sm" onClick={() => setPage(page - 1)}>
            {t('bo.previous')}
          </Button>
        )}
        {/* La liste ne dit pas s'il reste une page : une page vide permet de revenir. */}
        {(found.data?.length ?? 0) >= 20 && (
          <Button variant="secondary" size="sm" onClick={() => setPage(page + 1)}>
            {t('bo.more')}
          </Button>
        )}
      </div>
    </Section>
  );
}

function Returns() {
  const { t } = useI18n();
  return (
    <Pages<Return> path="admin/returns" label={t('aftersales.returns')}>
      {(rows, reload) => rows.map((row) => <ReturnCard key={row.id} row={row} onDone={reload} />)}
    </Pages>
  );
}

function ReturnCard({ row, onDone }: { readonly row: Return; readonly onDone: () => void }) {
  const { t } = useI18n();
  const { date } = useFormats();
  const { csrfToken } = useStaff();
  const [status, setStatus] = useState('');
  const [note, setNote] = useState('');
  const [refundId, setRefundId] = useState('');
  const form = useSave();
  const next = RETURN_TRANSITIONS[row.status];
  return (
    <li className={cardClass}>
      <div>
        <StatusPill tone="info" label={t(`return.status.${row.status}`)} />
      </div>
      <OrderLink id={row.orderId} />
      <p className="m-0 break-words">{row.reason}</p>
      <p className="m-0 text-sm text-muted">
        {t('bo.returns.quantity')} : {row.items.reduce((sum, item) => sum + item.quantity, 0)} ·{' '}
        {date(row.createdAt)}
        {row.note ? ` · ${row.note}` : ''}
      </p>
      {next.length > 0 && (
        <form
          noValidate
          className="flex flex-col gap-3"
          onSubmit={form.submit(async () => {
            await api(`admin/returns/${row.id}/status`, {
              body: {
                status,
                ...(note.trim() ? { note: note.trim() } : {}),
                ...(status === 'refunded' ? { refundId: refundId.trim() } : {}),
              },
              csrf: csrfToken,
            });
            setStatus('');
            onDone();
          })}
        >
          <Select
            emptyLabel={t('common.noOptions')}
            label={t('bo.returns.next')}
            placeholder={t('bo.returns.next.placeholder')}
            value={status}
            onChange={setStatus}
            options={next.map((value) => ({ value, label: t(`return.status.${value}`) }))}
          />
          <Input
            maxLength={1000}
            label={t('bo.returns.note')}
            placeholder={t('bo.returns.note.placeholder')}
            value={note}
            onChange={setNote}
          />
          {status === 'refunded' && (
            <Input
              maxLength={36}
              label={t('bo.returns.refund')}
              placeholder={t('bo.journal.id.placeholder')}
              value={refundId}
              onChange={setRefundId}
            />
          )}
          <Button
            type="submit"
            variant="secondary"
            className="self-start"
            disabled={form.pending || !status}
          >
            {t('bo.returns.apply')}
          </Button>
          <Feedback error={form.error} />
        </form>
      )}
    </li>
  );
}

function Disputes() {
  const { t } = useI18n();
  return (
    <Pages<Dispute> path="admin/disputes" label={t('aftersales.disputes')}>
      {(rows, reload) => rows.map((row) => <DisputeCard key={row.id} row={row} onDone={reload} />)}
    </Pages>
  );
}

function DisputeCard({ row, onDone }: { readonly row: Dispute; readonly onDone: () => void }) {
  const { t } = useI18n();
  const { can, csrfToken } = useStaff();
  const [team, setTeam] = useState('');
  const [reason, setReason] = useState('');
  const escalate = useSave();
  const close = useSave();
  return (
    <li className={cardClass}>
      <div>
        <StatusPill
          tone={row.status === 'closed' ? 'success' : 'warning'}
          label={t(`aftersales.dispute.status.${row.status}`)}
        />
      </div>
      <OrderLink id={row.orderId} />
      <p className="m-0 font-semibold">
        {t(`aftersales.category.${row.category}`)}
        {row.team ? ` · ${t(`bo.disputes.team.${row.team}`)}` : ''}
      </p>
      <Thread messages={row.messages.map((m) => ({ ...m, fromTeam: !m.fromBuyer }))} />
      {row.closingReason && <p className="m-0 text-sm break-words">{row.closingReason}</p>}
      {can('order:update') && row.status !== 'closed' && (
        <>
          <Reply path={`admin/disputes/${row.id}/messages`} onDone={onDone} />
          <form
            noValidate
            className="flex flex-col gap-3"
            onSubmit={escalate.submit(async () => {
              await api(`admin/disputes/${row.id}/escalate`, {
                body: { team },
                csrf: csrfToken,
              });
              onDone();
            })}
          >
            <Select
              emptyLabel={t('common.noOptions')}
              label={t('bo.disputes.team')}
              placeholder={t('bo.disputes.team.placeholder')}
              value={team}
              onChange={setTeam}
              options={SUPPORT_TEAMS.map((value) => ({
                value,
                label: t(`bo.disputes.team.${value}`),
              }))}
            />
            <Button
              type="submit"
              variant="secondary"
              className="self-start"
              disabled={escalate.pending || !team}
            >
              {t('bo.disputes.escalate')}
            </Button>
            <Feedback error={escalate.error} />
          </form>
          <form
            noValidate
            className="flex flex-col gap-3"
            onSubmit={close.submit(async () => {
              await api(`admin/disputes/${row.id}/close`, {
                body: { reason: reason.trim() },
                csrf: csrfToken,
              });
              onDone();
            })}
          >
            <Input
              maxLength={1000}
              label={t('bo.disputes.closeReason')}
              placeholder={t('bo.disputes.closeReason.placeholder')}
              value={reason}
              onChange={setReason}
            />
            <Button
              type="submit"
              variant="secondary"
              className="self-start"
              disabled={close.pending || !reason.trim()}
            >
              {t('bo.disputes.close')}
            </Button>
            <Feedback error={close.error} />
          </form>
        </>
      )}
    </li>
  );
}
