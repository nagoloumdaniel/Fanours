'use client';

import { useI18n } from '@fanours/i18n';
import { Button, Input, Select, StatusPill, Textarea, cardClass } from '@fanours/ui';
import { Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useCountries } from '@/lib/countries';
import { useSubmit } from '@/lib/forms';
import { useSession } from '@/lib/session';
import { useResource } from '@/lib/shop';
import type { BusinessAccount } from '@/lib/shop-types';
import { FormError } from '../auth/parts';
import { Failed, Loading } from '../shop/states';
import { PageTitle } from '../shared/page-title';
import { BackLink } from '../shared/back-link';
import { ConfirmButton } from '../shared/confirm-button';

const KINDS = [
  'company_registration',
  'tax_certificate',
  'import_license',
  'power_of_attorney',
] as const;
const ACCEPT = 'application/pdf,image/jpeg,image/png,image/webp';
const MAX_BYTES = 10 * 1024 * 1024;

const TONE = {
  pending: 'warning',
  approved: 'success',
  rejected: 'error',
  suspended: 'error',
} as const;

// Champ, longueur maximale, obligatoire, autocomplétion.
const FIELDS = [
  ['legalName', 200, true, 'organization'],
  ['tradeName', 200, false, 'off'],
  ['taxId', 60, false, 'off'],
  ['contactRole', 80, true, 'organization-title'],
  ['phone', 30, true, 'tel'],
] as const;

type Draft = Record<(typeof FIELDS)[number][0] | 'country' | 'address', string>;

const draftOf = (account: BusinessAccount | null): Draft => ({
  legalName: account?.legalName ?? '',
  tradeName: account?.tradeName ?? '',
  taxId: account?.taxId ?? '',
  contactRole: account?.contactRole ?? '',
  phone: account?.phone ?? '',
  country: account?.country ?? '',
  address: account?.address ?? '',
});

export function BusinessPage() {
  const { t } = useI18n();
  const { session, failed, retry } = useSession((found) => found.state === 'authenticated');
  const found = useResource<{ account: BusinessAccount | null }>(session ? 'business' : null);
  const back = <BackLink path="account">{t('account.back')}</BackLink>;
  const title = (
    <div className="flex flex-col items-start gap-2">
      <PageTitle title={t('business.title')} />
      {back}
    </div>
  );

  if (failed || found.code) {
    return (
      <div className="flex flex-col gap-6">
        {title}
        <Failed code={found.code ?? 'network'} onRetry={found.code ? found.reload : retry} />
      </div>
    );
  }
  if (!session || !found.data) {
    return (
      <div className="flex flex-col gap-6">
        {title}
        <Loading />
      </div>
    );
  }
  const { account } = found.data;

  return (
    <div className="flex max-w-2xl flex-col gap-8">
      <PageTitle title={t('business.title')}>
        {back}
        <p className="m-0 text-muted">{t('business.intro')}</p>
        {account && (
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
        )}
        {account?.reviewNote && (
          <p className="m-0 rounded-md bg-surface-secondary px-3 py-2 text-sm break-words">
            {account.reviewNote}
          </p>
        )}
      </PageTitle>
      {/* Suspendu : le profil est figé, les justificatifs restent déposables. */}
      {account?.status !== 'suspended' && (
        <Profile
          key={account?.updatedAt ?? 'new'}
          account={account}
          csrf={session.csrfToken}
          onSaved={found.reload}
        />
      )}
      {account && <Documents account={account} csrf={session.csrfToken} onChange={found.reload} />}
    </div>
  );
}

function Profile({
  account,
  csrf,
  onSaved,
}: {
  readonly account: BusinessAccount | null;
  readonly csrf: string;
  readonly onSaved: () => void;
}) {
  const { t } = useI18n();
  const { options } = useCountries();
  const [draft, setDraft] = useState(() => draftOf(account));
  const [errors, setErrors] = useState<Partial<Record<keyof Draft, string>>>({});
  const form = useSubmit();

  const save = form.submit(async () => {
    const found: Partial<Record<keyof Draft, string>> = {};
    const required = [...FIELDS.filter(([, , needed]) => needed).map(([name]) => name)];
    for (const name of [...required, 'country', 'address'] as const) {
      if (!draft[name].trim()) found[name] = t('auth.field.required');
    }
    if (draft.phone.trim() && !/^\+?[0-9 ().-]{6,30}$/.test(draft.phone.trim())) {
      found.phone = t('address.phone.invalid');
    }
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    await api('business', {
      body: {
        ...draft,
        tradeName: draft.tradeName.trim() || null,
        taxId: draft.taxId.trim() || null,
      },
      csrf,
      method: 'PUT',
    });
    onSaved();
  });

  return (
    <form noValidate onSubmit={save} className="grid min-w-0 gap-3 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <Select
          emptyLabel={t('common.noOptions')}
          label={t('business.country')}
          placeholder={t('import.country.placeholder')}
          value={draft.country}
          onChange={(country) => setDraft({ ...draft, country })}
          options={options}
          {...(errors.country ? { error: errors.country } : {})}
        />
      </div>
      {FIELDS.map(([name, maxLength, required, autoComplete]) => (
        <Input
          key={name}
          name={name}
          maxLength={maxLength}
          required={required}
          autoComplete={autoComplete}
          {...(name === 'phone' ? { type: 'tel' as const, inputMode: 'tel' as const } : {})}
          label={t(`business.${name}`)}
          placeholder={t(`business.${name}.placeholder`)}
          value={draft[name]}
          onChange={(next) => setDraft({ ...draft, [name]: next })}
          {...(errors[name] ? { error: errors[name] } : {})}
        />
      ))}
      <div className="sm:col-span-2">
        <Textarea
          maxLength={500}
          required
          label={t('business.address')}
          placeholder={t('business.address.placeholder')}
          value={draft.address}
          onChange={(address) => setDraft({ ...draft, address })}
          {...(errors.address ? { error: errors.address } : {})}
        />
      </div>
      {account?.status === 'approved' && (
        <p className="m-0 text-sm text-muted sm:col-span-2">{t('business.reviewAgain')}</p>
      )}
      <div className="flex flex-col gap-3 sm:col-span-2">
        <FormError message={form.error} />
        <Button type="submit" disabled={form.pending} aria-busy={form.pending || undefined}>
          {t(account ? 'business.save' : 'business.submit')}
        </Button>
      </div>
    </form>
  );
}

function Documents({
  account,
  csrf,
  onChange,
}: {
  readonly account: BusinessAccount;
  readonly csrf: string;
  readonly onChange: () => void;
}) {
  const { t } = useI18n();
  const [kind, setKind] = useState('');
  const [problem, setProblem] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const form = useSubmit({
    conflict: 'business.documents.duplicate',
    validation_failed: 'business.documents.invalid',
  });

  const send = (file: File) =>
    form.submit(async () => {
      setProblem(undefined);
      if (file.size > MAX_BYTES) {
        setProblem(t('error.payload_too_large'));
        return;
      }
      const params = new URLSearchParams({ kind, name: file.name.slice(0, 200) });
      await api(`business/documents?${params.toString()}`, { file, csrf });
      onChange();
    })();

  const remove = (id: string) =>
    form.submit(async () => {
      await api(`business/documents/${id}`, { method: 'DELETE', csrf });
      onChange();
    })();

  return (
    <section aria-labelledby="documents-title" className="flex flex-col gap-4">
      <h2 id="documents-title" className="m-0 text-xl">
        {t('business.documents.title')}
      </h2>
      <p className="m-0 text-sm text-muted">{t('business.documents.hint')}</p>
      {account.documents.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {account.documents.map((document) => (
            <li
              key={document.id}
              className={`${cardClass} flex flex-wrap items-center justify-between gap-3`}
            >
              <div className="min-w-0">
                <p className="m-0 font-semibold break-all">{document.fileName}</p>
                <p className="m-0 text-sm text-muted">{t(`business.kind.${document.kind}`)}</p>
              </div>
              {account.status !== 'suspended' && (
                <ConfirmButton
                  size="sm"
                  label={t('business.documents.remove')}
                  itemName={document.fileName}
                  disabled={form.pending}
                  onConfirm={() => void remove(document.id)}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      <Select
        emptyLabel={t('common.noOptions')}
        label={t('business.documents.kind')}
        placeholder={t('business.documents.kind.placeholder')}
        value={kind}
        onChange={setKind}
        options={KINDS.map((value) => ({ value, label: t(`business.kind.${value}`) }))}
      />
      {/* Le champ natif reste caché : le bouton l'ouvre. */}
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        className="sr-only"
        tabIndex={-1}
        aria-label={t('business.documents.add')}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void send(file);
        }}
      />
      <Button
        variant="secondary"
        className="self-start"
        iconStart={<Upload className="size-4" />}
        disabled={!kind || form.pending}
        aria-busy={form.pending || undefined}
        onClick={() => input.current?.click()}
      >
        {t('business.documents.add')}
      </Button>
      <FormError message={problem ?? form.error} />
    </section>
  );
}
