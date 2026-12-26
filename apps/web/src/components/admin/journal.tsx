'use client';

import { useI18n } from '@fanours/i18n';
import { Button, Input, Select, StatusPill, Table } from '@fanours/ui';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { downloadCsv } from '@/lib/download';
import { query, useFormats, useResource } from '@/lib/shop';
import { Failed } from '../shop/states';
import { Empty, PageTitle } from './common';
import { useStaff } from './context';
import { Feedback, useSave } from './form';

const RESULTS = ['success', 'failure', 'denied', 'ignored'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

interface Entry {
  readonly id: number;
  readonly occurredAt: string;
  readonly actorId: string | null;
  readonly action: string;
  readonly objectType: string;
  readonly objectId: string;
  readonly result: (typeof RESULTS)[number];
  readonly correlationId: string;
  readonly metadata?: Record<string, unknown>;
}

const EMPTY = {
  from: '',
  to: '',
  actorId: '',
  action: '',
  objectType: '',
  objectId: '',
  result: '',
  correlationId: '',
};

export function JournalPage() {
  const { t } = useI18n();
  const { date } = useFormats();
  const { can, csrfToken } = useStaff();
  const [filter, setFilter] = useState(EMPTY);
  const [before, setBefore] = useState<number>();
  const form = useSave();
  const [truncated, setTruncated] = useState(false);

  // Lien « historique » d'un objet : le filtre vient de l'adresse.
  useEffect(() => {
    const objectId = new URLSearchParams(window.location.search).get('objectId');
    if (objectId) setFilter((current) => ({ ...current, objectId }));
  }, []);

  // Une saisie incomplète ne filtre pas encore.
  const sent = {
    ...filter,
    from: DAY.test(filter.from) ? filter.from : '',
    to: DAY.test(filter.to) ? filter.to : '',
    actorId: UUID.test(filter.actorId) ? filter.actorId : '',
    result: filter.result === 'all' ? '' : filter.result,
  };
  const found = useResource<{ entries: Entry[] }>(
    `admin/audit-log?${query({ ...sent, before: before ? String(before) : '' })}`,
  );
  const set = (key: keyof typeof EMPTY) => (value: string) => {
    setFilter((current) => ({ ...current, [key]: value }));
    setBefore(undefined);
  };
  const last = found.data?.entries.at(-1);

  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={t('bo.nav.journal')} />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {(
          [
            ['from', 'bo.from', 'bo.date.placeholder'],
            ['to', 'bo.to', 'bo.date.placeholder'],
            ['actorId', 'bo.journal.actor', 'bo.journal.id.placeholder'],
            ['action', 'bo.journal.action', 'bo.journal.action.placeholder'],
            ['objectType', 'bo.journal.objectType', 'bo.journal.objectType.placeholder'],
            ['objectId', 'bo.journal.objectId', 'bo.journal.id.placeholder'],
            ['correlationId', 'bo.journal.correlation', 'bo.journal.id.placeholder'],
          ] as const
        ).map(([key, label, placeholder]) => (
          <Input
            key={key}
            maxLength={80}
            label={t(label)}
            placeholder={t(placeholder)}
            value={filter[key]}
            onChange={set(key)}
          />
        ))}
        <Select
          emptyLabel={t('common.noOptions')}
          label={t('bo.journal.result')}
          placeholder={t('admin.filter.all')}
          value={filter.result}
          onChange={set('result')}
          options={[
            { value: 'all', label: t('admin.filter.all') },
            ...RESULTS.map((value) => ({ value, label: t(`bo.journal.result.${value}`) })),
          ]}
        />
      </div>
      <div className="flex flex-wrap items-start gap-3">
        <Verify />
        {can('audit_log:export') && (
          <form
            onSubmit={form.submit(async () => {
              const body = Object.fromEntries(Object.entries(sent).filter(([, value]) => value));
              const file = await api<{ csv: string; truncated: boolean }>(
                'admin/audit-log/export',
                { body, csrf: csrfToken },
              );
              setTruncated(file.truncated);
              downloadCsv('journal.csv', file.csv);
            })}
          >
            <Button type="submit" variant="secondary" disabled={form.pending}>
              {t('bo.journal.export')}
            </Button>
            <Feedback error={form.error} />
            {truncated && <p className="m-0 text-sm">{t('bo.journal.truncated')}</p>}
          </form>
        )}
      </div>
      {found.code ? (
        <Failed code={found.code} onRetry={found.reload} />
      ) : (
        <Table
          caption={t('bo.nav.journal')}
          loading={!found.data}
          rows={found.data?.entries ?? []}
          getRowKey={(row) => String(row.id)}
          empty={<Empty />}
          columns={[
            {
              key: 'date',
              header: t('bo.col.date'),
              render: (row) => (
                <span title={row.occurredAt}>
                  {date(row.occurredAt)}
                  <span className="block text-xs text-muted">
                    {row.occurredAt.slice(11, 19)} UTC
                  </span>
                </span>
              ),
            },
            {
              key: 'author',
              header: t('bo.journal.author'),
              render: (row) => (
                <span className="break-all">{row.actorId ?? t('bo.journal.system')}</span>
              ),
            },
            {
              key: 'action',
              header: t('bo.journal.event'),
              render: (row) => <span className="break-all">{row.action}</span>,
            },
            {
              key: 'object',
              header: t('bo.journal.object'),
              render: (row) => (
                <span className="break-all">
                  {row.objectType} · {row.objectId}
                  {row.metadata && Object.keys(row.metadata).length > 0 && (
                    <span className="block text-xs text-muted">{JSON.stringify(row.metadata)}</span>
                  )}
                </span>
              ),
            },
            {
              key: 'result',
              header: t('bo.journal.result'),
              render: (row) => (
                <StatusPill
                  tone={row.result === 'success' ? 'success' : 'error'}
                  label={t(`bo.journal.result.${row.result}`)}
                />
              ),
            },
            {
              key: 'correlation',
              header: t('bo.journal.correlation'),
              render: (row) => <span className="text-xs break-all">{row.correlationId}</span>,
            },
          ]}
        />
      )}
      {last && found.data?.entries.length === 50 && (
        <Button variant="secondary" className="self-start" onClick={() => setBefore(last.id)}>
          {t('bo.more')}
        </Button>
      )}
    </div>
  );
}

function Verify() {
  const { t } = useI18n();
  const [report, setReport] = useState<{ checked: number; brokenAtId: number | null }>();
  const form = useSave();
  return (
    <form
      className="flex flex-col gap-1"
      onSubmit={form.submit(async () => {
        setReport(await api('admin/audit-log/verify'));
      })}
    >
      <Button type="submit" disabled={form.pending}>
        {t('bo.journal.verify')}
      </Button>
      <p role="status" className="m-0 text-sm">
        {report &&
          (report.brokenAtId === null
            ? t('bo.journal.intact', { count: report.checked })
            : t('bo.journal.broken', { id: report.brokenAtId }))}
      </p>
      <Feedback error={form.error} />
    </form>
  );
}
