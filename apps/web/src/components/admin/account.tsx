'use client';

import { useI18n } from '@fanours/i18n';
import { Button, Input, Select, StatusPill, Textarea, buttonClass } from '@fanours/ui';
import { Download } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useCountries } from '@/lib/countries';
import { useSubmit } from '@/lib/forms';
import { pathFor } from '@/lib/locale';
import { useFormats, useResource } from '@/lib/shop';
import type { BusinessAccount } from '@/lib/shop-types';
import { FormError } from '../auth/parts';
import { Failed, Loading } from '../shop/states';
import { TONE } from './accounts';
import { FourEyes, PageTitle } from './common';
import { useStaff } from './context';
import type { AccountChange, Approval } from './types';

interface File {
  readonly account: BusinessAccount;
  readonly sharedDocumentIds: readonly string[];
  readonly history: readonly {
    readonly action:
      | 'submitted'
      | 'resubmitted'
      | 'approval_requested'
      | 'approved'
      | 'rejected'
      | 'needs_information'
      | 'suspended';
    readonly note: string | null;
    readonly at: string;
  }[];
}

export function AccountPage({ id }: { readonly id: string }) {
  const { locale, t } = useI18n();
  const { can } = useStaff();
  const found = useResource<File>(`admin/business-accounts/${encodeURIComponent(id)}`);
  const approver = can('business_account:approve');
  const approvals = useResource<Approval<AccountChange>[]>(
    approver ? 'admin/business-approvals' : null,
  );
  const code = found.code ?? approvals.code;
  const reload = () => {
    found.reload();
    approvals.reload();
  };

  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <Link
        href={pathFor(locale, 'admin/clients')}
        className={buttonClass('secondary', 'md', 'self-start')}
      >
        {t('admin.accounts.back')}
      </Link>
      {code ? (
        <Failed code={code} onRetry={reload} />
      ) : !found.data ? (
        <Loading />
      ) : (
        <>
          <Details file={found.data} />
          <Documents id={id} file={found.data} />
          {approver && (
            <FourEyes
              title="admin.accounts.approval"
              path="admin/business-approvals"
              canApprove
              canExecute
              onDone={reload}
              changes={(approvals.data ?? [])
                .filter((entry) => entry.change.businessAccountId === id)
                .map((entry) => ({
                  ...entry,
                  title: found.data!.account.legalName,
                  details: [
                    `${t('admin.accounts.priceGroup')} : ${entry.change.priceGroup ?? t('admin.accounts.priceGroup.none')}`,
                    entry.change.note,
                  ],
                }))}
            />
          )}
          {approver && <AskApproval id={id} onDone={reload} />}
          {found.data.account.status === 'suspended' ? (
            <p className="m-0 rounded-md bg-surface-secondary px-3 py-2 text-sm">
              {t('admin.accounts.lift')}
            </p>
          ) : (
            <Decide id={id} onDone={reload} />
          )}
          <History file={found.data} />
        </>
      )}
    </div>
  );
}

function Details({ file }: { readonly file: File }) {
  const { t } = useI18n();
  const { name } = useCountries();
  const { account } = file;
  const rows = [
    ['business.legalName', account.legalName],
    ['business.tradeName', account.tradeName],
    ['business.country', name(account.country)],
    ['business.address', account.address],
    ['business.taxId', account.taxId],
    ['business.phone', account.phone],
    ['business.contactRole', account.contactRole],
  ] as const;
  return (
    <>
      <PageTitle title={account.legalName}>
        <div>
          <StatusPill
            tone={TONE[account.status]}
            label={t(
              account.infoRequested
                ? 'business.status.needs_information'
                : `business.status.${account.status}`,
            )}
          />
        </div>
        {account.reviewNote && <p className="m-0 text-sm break-words">{account.reviewNote}</p>}
      </PageTitle>
      <section aria-label={t('admin.accounts.details')}>
        <h2 className="m-0 mb-3 text-xl">{t('admin.accounts.details')}</h2>
        <dl className="m-0 grid gap-3 sm:grid-cols-2">
          {rows.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-sm text-muted">{t(label)}</dt>
              <dd className="m-0 break-words">{value ?? '-'}</dd>
            </div>
          ))}
        </dl>
      </section>
    </>
  );
}

function Documents({ id, file }: { readonly id: string; readonly file: File }) {
  const { t } = useI18n();
  const { csrfToken, can } = useStaff();
  const form = useSubmit();
  const open = (document: string) =>
    form.submit(async () => {
      const { url } = await api<{ url: string }>(
        `admin/business-accounts/${id}/documents/${document}/link`,
        { body: {}, csrf: csrfToken },
      );
      window.location.assign(`/api${url}`);
    })();
  const { documents } = file.account;
  return (
    <section aria-label={t('admin.accounts.documents')} className="flex flex-col gap-3">
      <h2 className="m-0 text-xl">{t('admin.accounts.documents')}</h2>
      <FormError message={form.error} />
      {documents.length === 0 ? (
        <p className="m-0 text-muted">{t('admin.accounts.documents.empty')}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {documents.map((document) => (
            <li
              key={document.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-4"
            >
              <div className="min-w-0">
                <p className="m-0 font-semibold break-all">{document.fileName}</p>
                <p className="m-0 text-sm text-muted">{t(`business.kind.${document.kind}`)}</p>
                {file.sharedDocumentIds.includes(document.id) && (
                  <p className="m-0 text-sm text-error">{t('admin.accounts.documents.shared')}</p>
                )}
              </div>
              {can('business_document:read') && (
                <Button
                  variant="secondary"
                  size="sm"
                  iconStart={<Download className="size-4" />}
                  disabled={form.pending}
                  onClick={() => void open(document.id)}
                  aria-label={`${t('invoices.download')} : ${document.fileName}`}
                >
                  {t('invoices.download')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function AskApproval({ id, onDone }: { readonly id: string; readonly onDone: () => void }) {
  const { t } = useI18n();
  const { csrfToken } = useStaff();
  const [group, setGroup] = useState('');
  const [note, setNote] = useState('');
  const [invalid, setInvalid] = useState(false);
  const form = useSubmit();
  const send = form.submit(async () => {
    const wrong = !note.trim() || (group.trim() !== '' && !/^[a-z0-9-]{1,40}$/.test(group.trim()));
    setInvalid(wrong);
    if (wrong) return;
    await api(`admin/business-accounts/${id}/approval`, {
      body: { note: note.trim(), priceGroup: group.trim() || null },
      csrf: csrfToken,
    });
    setNote('');
    onDone();
  });
  return (
    <form noValidate onSubmit={send} className="flex flex-col gap-3">
      <h2 className="m-0 text-xl">{t('admin.accounts.approval.submit')}</h2>
      <Input
        maxLength={40}
        label={t('admin.accounts.priceGroup')}
        placeholder={t('admin.accounts.priceGroup.none')}
        value={group}
        onChange={setGroup}
      />
      <Textarea
        maxLength={2000}
        required
        label={t('admin.accounts.approval.note')}
        placeholder={t('admin.accounts.approval.note.placeholder')}
        value={note}
        onChange={setNote}
      />
      {invalid && <FormError message={t('admin.invalid')} />}
      <FormError message={form.error} />
      <Button type="submit" className="self-start" disabled={form.pending}>
        {t('admin.accounts.approval.submit')}
      </Button>
    </form>
  );
}

const DECISIONS = ['needs_information', 'rejected', 'suspended'] as const;

function Decide({ id, onDone }: { readonly id: string; readonly onDone: () => void }) {
  const { t } = useI18n();
  const { csrfToken } = useStaff();
  const [decision, setDecision] = useState('');
  const [note, setNote] = useState('');
  const [invalid, setInvalid] = useState(false);
  const form = useSubmit();
  const send = form.submit(async () => {
    const wrong = !decision || !note.trim();
    setInvalid(wrong);
    if (wrong) return;
    await api(`admin/business-accounts/${id}/decision`, {
      body: { decision, note: note.trim() },
      csrf: csrfToken,
    });
    setDecision('');
    setNote('');
    onDone();
  });
  return (
    <form noValidate onSubmit={send} className="flex flex-col gap-3">
      <h2 className="m-0 text-xl">{t('admin.accounts.decide')}</h2>
      <Select
        emptyLabel={t('common.noOptions')}
        label={t('admin.accounts.decision')}
        placeholder={t('admin.rules.field.choose')}
        value={decision}
        onChange={setDecision}
        options={DECISIONS.map((value) => ({
          value,
          label: t(`admin.accounts.decision.${value}`),
        }))}
      />
      <Textarea
        maxLength={2000}
        required
        label={t('admin.accounts.note')}
        placeholder={t('admin.accounts.note.placeholder')}
        value={note}
        onChange={setNote}
      />
      {invalid && <FormError message={t('admin.invalid')} />}
      <FormError message={form.error} />
      <Button type="submit" variant="secondary" className="self-start" disabled={form.pending}>
        {t('admin.accounts.decide.submit')}
      </Button>
    </form>
  );
}

function History({ file }: { readonly file: File }) {
  const { t } = useI18n();
  const { date } = useFormats();
  return (
    <section aria-label={t('admin.accounts.history')} className="flex flex-col gap-3">
      <h2 className="m-0 text-xl">{t('admin.accounts.history')}</h2>
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {file.history.map((event) => (
          <li key={`${event.at}-${event.action}`}>
            <p className="m-0 font-semibold">{t(`admin.history.${event.action}`)}</p>
            <p className="m-0 text-sm break-words text-muted">
              {date(event.at)}
              {event.note ? ` · ${event.note}` : ''}
            </p>
          </li>
        ))}
      </ol>
    </section>
  );
}
