'use client';

import { useI18n } from '@fanours/i18n';
import { Button, Input, KpiCard, Select, StatusPill, Textarea } from '@fanours/ui';
import { Landmark } from 'lucide-react';
import { useState } from 'react';
import { api } from '@/lib/api';
import { downloadCsv } from '@/lib/download';
import { query, useFormats, useResource } from '@/lib/shop';
import { Failed, Loading } from '../shop/states';
import { ConfirmAction, FourEyes, PageTitle, Section, cardClass } from './common';
import { useStaff } from './context';
import { Feedback, useSave } from './form';
import type { Approval } from './types';

type Basis = 'gross_revenue' | 'orders_created' | 'cash_received';
type State = 'open' | 'investigating' | 'pending_review' | 'accepted' | 'resolved';
interface Line {
  readonly id: string;
  readonly reference: string;
  readonly kind: 'payment' | 'refund';
  readonly currency: string;
  readonly day: string;
  readonly orderNumber: string | null;
  readonly internalMinor: number | null;
  readonly providerMinor: number | null;
  readonly differenceMinor: number;
  readonly status: 'variance' | 'missing_internal' | 'missing_provider';
  readonly state: State;
  readonly note: string | null;
  readonly ownerId: string | null;
  readonly history: readonly {
    id: number;
    action: 'investigate' | 'accept' | 'resolve' | 'approve';
    note: string;
    at: string;
  }[];
}

const STATES: readonly State[] = [
  'open',
  'investigating',
  'pending_review',
  'accepted',
  'resolved',
];
const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
const today = () => new Date().toISOString().slice(0, 10);

export function FinancePage() {
  const { t } = useI18n();
  const [from, setFrom] = useState(() => `${today().slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const valid = isDay(from) && isDay(to) && from <= to;
  return (
    <div className="flex flex-col gap-8">
      <PageTitle title={t('bo.nav.finance')} />
      <Section title={t('bo.finance.period')}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input
            maxLength={10}
            label={t('bo.from')}
            placeholder={t('bo.date.placeholder')}
            value={from}
            onChange={setFrom}
          />
          <Input
            maxLength={10}
            label={t('bo.to')}
            placeholder={t('bo.date.placeholder')}
            value={to}
            onChange={setTo}
          />
        </div>
        {valid ? (
          <Figures from={from} to={to} />
        ) : (
          <p role="alert" className="m-0 text-sm text-error">
            {t('bo.date.invalid')}
          </p>
        )}
      </Section>
      <Reconciliation />
      <Export from={from} to={to} valid={valid} />
    </div>
  );
}

function Figures({ from, to }: { readonly from: string; readonly to: string }) {
  const { t } = useI18n();
  const { money } = useFormats();
  const found = useResource<{
    figures: { basis: Basis; currency: string | null; amountMinor: number | null; count: number }[];
  }>(`admin/finance/summary?${query({ from, to })}`);
  if (found.code) return <Failed code={found.code} onRetry={found.reload} />;
  if (!found.data) return <Loading />;
  return (
    <>
      {found.data.figures.length === 0 && <p className="m-0 text-muted">{t('bo.none')}</p>}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {found.data.figures.map((figure) => (
          <KpiCard
            key={`${figure.basis}-${figure.currency}`}
            icon={<Landmark className="size-5" />}
            label={t(`bo.finance.basis.${figure.basis}`)}
            value={
              figure.amountMinor === null || !figure.currency
                ? String(figure.count)
                : money(figure.amountMinor, figure.currency)
            }
          />
        ))}
      </div>
      <p className="m-0 text-sm text-muted">{t('bo.finance.fees')}</p>
    </>
  );
}

function Reconciliation() {
  const { t } = useI18n();
  const { can, csrfToken } = useStaff();
  const [day, setDay] = useState(today);
  const [state, setState] = useState('all');
  const found = useResource<{ lines: Line[]; counts: Partial<Record<State, number>> }>(
    `admin/finance/reconciliations/lines?${query({ state: state === 'all' ? '' : state })}`,
  );
  const form = useSave();
  return (
    <Section title={t('bo.finance.reconciliation')}>
      {can('export_financial:export') && (
        <form
          noValidate
          className="flex flex-col gap-3 sm:max-w-sm"
          onSubmit={form.submit(async () => {
            await api('admin/finance/reconciliations', { body: { day }, csrf: csrfToken });
            found.reload();
          })}
        >
          <Input
            maxLength={10}
            label={t('bo.finance.day')}
            placeholder={t('bo.date.placeholder')}
            value={day}
            onChange={setDay}
          />
          <Button type="submit" className="self-start" disabled={form.pending || !isDay(day)}>
            {t('bo.finance.run')}
          </Button>
          <Feedback error={form.error} saved={form.saved} />
        </form>
      )}
      <ul className="m-0 flex list-none flex-wrap gap-3 p-0 text-sm">
        {STATES.map((value) => (
          <li key={value}>
            {t(`bo.finance.state.${value}`)} : {found.data?.counts[value] ?? 0}
          </li>
        ))}
      </ul>
      <Select
        emptyLabel={t('common.noOptions')}
        label={t('admin.filter.status')}
        placeholder={t('admin.filter.all')}
        value={state}
        onChange={setState}
        options={[
          { value: 'all', label: t('admin.filter.all') },
          ...STATES.map((value) => ({ value, label: t(`bo.finance.state.${value}`) })),
        ]}
      />
      {found.code ? (
        <Failed code={found.code} onRetry={found.reload} />
      ) : !found.data ? (
        <Loading />
      ) : found.data.lines.length === 0 ? (
        <p className="m-0 text-muted">{t('bo.none')}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {found.data.lines.map((line) => (
            <Gap key={line.id} line={line} onDone={found.reload} />
          ))}
        </ul>
      )}
    </Section>
  );
}

function Gap({ line, onDone }: { readonly line: Line; readonly onDone: () => void }) {
  const { t } = useI18n();
  const { money, date } = useFormats();
  const { can, csrfToken, userId } = useStaff();
  const [action, setAction] = useState('');
  const [note, setNote] = useState('');
  const form = useSave();
  const amount = (value: number | null) =>
    value === null ? t('bo.unavailable') : money(value, line.currency);
  return (
    <li className={cardClass}>
      <div>
        <StatusPill tone="warning" label={t(`bo.finance.status.${line.status}`)} />
      </div>
      <p className="m-0 font-semibold break-all">
        {line.orderNumber ?? '-'} · {t(`bo.finance.kind.${line.kind}`)} · {line.reference}
      </p>
      <p className="m-0 text-sm tabular-nums">
        {line.day} · {t('bo.finance.shop')} {amount(line.internalMinor)} ·{' '}
        {t('bo.finance.provider')} {amount(line.providerMinor)} · {t('bo.finance.gap')}{' '}
        {money(line.differenceMinor, line.currency)}
      </p>
      <p className="m-0 text-sm text-muted">{t(`bo.finance.state.${line.state}`)}</p>
      {line.history.length > 0 && (
        <ol className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
          {line.history.map((entry) => (
            <li key={`${entry.at}-${entry.action}`} className="break-words">
              {date(entry.at)} · {t(`bo.finance.decision.${entry.action}`)} · {entry.note}
            </li>
          ))}
        </ol>
      )}
      {line.state === 'pending_review' &&
        line.ownerId !== userId &&
        can('export_financial:approve') && (
          <div>
            <ConfirmAction
              label={t('bo.finance.approve', { reference: line.reference })}
              onConfirm={async () => {
                // Refusé ou non, la ligne est relue : la proposition a pu changer.
                try {
                  await api(`admin/finance/reconciliations/lines/${line.id}/approve`, {
                    body: { noteId: line.history.at(-1)?.id },
                    csrf: csrfToken,
                  });
                } finally {
                  onDone();
                }
              }}
            />
          </div>
        )}
      {can('export_financial:update') && line.state !== 'resolved' && (
        <form
          noValidate
          aria-label={t('bo.finance.treat', { reference: line.reference })}
          className="flex flex-col gap-3"
          onSubmit={form.submit(async () => {
            await api(`admin/finance/reconciliations/lines/${line.id}`, {
              method: 'PATCH',
              body: { action, note: note.trim() },
              csrf: csrfToken,
            });
            onDone();
          })}
        >
          <Select
            emptyLabel={t('common.noOptions')}
            label={t('bo.finance.decision')}
            placeholder={t('admin.rules.field.choose')}
            value={action}
            onChange={setAction}
            options={(['investigate', 'accept', 'resolve'] as const).map((value) => ({
              value,
              label: t(`bo.finance.decision.${value}`),
            }))}
          />
          <Textarea
            rows={2}
            maxLength={1000}
            label={t('bo.finance.note')}
            placeholder={t('bo.finance.note.placeholder')}
            value={note}
            onChange={setNote}
          />
          <Button
            type="submit"
            variant="secondary"
            className="self-start"
            disabled={form.pending || !action || note.trim().length < 10}
          >
            {t('bo.save')}
          </Button>
          <Feedback error={form.error} />
        </form>
      )}
    </li>
  );
}

function Export({
  from,
  to,
  valid,
}: {
  readonly from: string;
  readonly to: string;
  readonly valid: boolean;
}) {
  const { t } = useI18n();
  const { can, csrfToken } = useStaff();
  const found = useResource<Approval<{ from: string; to: string }>[]>('admin/finance/exports');
  const form = useSave();
  return (
    <Section title={t('bo.finance.export')}>
      <p className="m-0 text-sm text-muted">{t('bo.finance.export.hint')}</p>
      {can('export_financial:export') && (
        <form
          className="flex flex-col gap-2"
          onSubmit={form.submit(async () => {
            await api('admin/finance/exports', { body: { from, to }, csrf: csrfToken });
            found.reload();
          })}
        >
          <Button type="submit" className="self-start" disabled={form.pending || !valid}>
            {t('bo.finance.export.ask')}
          </Button>
          <Feedback error={form.error} saved={form.saved} />
        </form>
      )}
      {found.code ? (
        <Failed code={found.code} onRetry={found.reload} />
      ) : (
        <FourEyes
          title="bo.finance.export.title"
          executeLabel="bo.finance.export.download"
          path="admin/finance/exports"
          canApprove={can('export_financial:approve')}
          canExecute={can('export_financial:export')}
          onDone={found.reload}
          onExecuted={(result) => downloadCsv('finance.csv', (result as { csv: string }).csv)}
          changes={(found.data ?? []).map((entry) => ({
            ...entry,
            title: `${entry.change.from} – ${entry.change.to}`,
            details: [],
          }))}
        />
      )}
    </Section>
  );
}
