'use client';

import { useI18n } from '@fanours/i18n';
import { Button, Checkbox, Input, Select, StatusPill, Table, Textarea } from '@fanours/ui';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useCountries } from '@/lib/countries';
import { useResource } from '@/lib/shop';
import { Failed } from '../shop/states';
import { Empty, FourEyes, PageTitle, Section } from './common';
import { useStaff } from './context';
import { Feedback, useSave } from './form';
import type { Approval } from './types';

type Sales = 'open' | 'quote_only' | 'blocked';
const SALES: readonly Sales[] = ['open', 'quote_only', 'blocked'];
const INCOTERMS = ['EXW', 'FCA', 'FOB', 'CFR', 'CIF', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP'];
const RULES = ['vat', 'duty'] as const;

interface Profile {
  readonly code: string;
  readonly salesStatus: Sales;
  readonly requiredRuleTypes: readonly string[];
  readonly revision: number;
  readonly incoterms: readonly string[];
  readonly currencies: readonly string[];
  readonly requiredDocuments: readonly string[];
  readonly taxIdRequired: boolean;
  readonly statusReason: string | null;
}

export function CountriesPage() {
  const { t } = useI18n();
  const { name } = useCountries();
  const { can } = useStaff();
  const profiles = useResource<Profile[]>('admin/compliance/countries');
  const registry = useResource<{ code: string }[]>('admin/compliance/country-registry');
  const changes = useResource<
    Approval<{ code: string; salesStatus: Sales; reason: string | null }>[]
  >('admin/compliance/country-changes');
  const [code, setCode] = useState('');
  const current = profiles.data?.find((profile) => profile.code === code);
  const failed = profiles.code ?? registry.code ?? changes.code;
  const reload = () => {
    profiles.reload();
    changes.reload();
  };

  if (failed) return <Failed code={failed} onRetry={reload} />;
  return (
    <div className="flex flex-col gap-8">
      <PageTitle title={t('bo.nav.countries')} />
      <Table
        caption={t('bo.nav.countries')}
        loading={!profiles.data}
        rows={profiles.data ?? []}
        getRowKey={(row) => row.code}
        empty={<Empty />}
        columns={[
          { key: 'country', header: t('bo.col.country'), render: (row) => name(row.code) },
          {
            key: 'sales',
            header: t('bo.countries.sales'),
            render: (row) => (
              <StatusPill
                tone={row.salesStatus === 'open' ? 'success' : 'warning'}
                label={t(`bo.countries.sales.${row.salesStatus}`)}
              />
            ),
          },
          {
            key: 'incoterms',
            header: t('bo.countries.incoterms'),
            render: (row) => row.incoterms.join(', '),
          },
          {
            key: 'currencies',
            header: t('bo.promo.currency'),
            render: (row) => row.currencies.join(', ') || '-',
          },
        ]}
      />
      <Select
        emptyLabel={t('common.noOptions')}
        label={t('bo.countries.pick')}
        placeholder={t('admin.rules.field.choose')}
        value={code}
        onChange={setCode}
        options={(registry.data ?? []).map((entry) => ({
          value: entry.code,
          label: name(entry.code),
        }))}
      />
      {code && can('country:update') && profiles.data && (
        <CountryForm key={code} code={code} profile={current} onDone={reload} />
      )}
      <FourEyes
        title="bo.countries.pending"
        path="admin/compliance/country-changes"
        canApprove={can('country:approve')}
        canExecute={can('country:update')}
        onDone={reload}
        changes={(changes.data ?? []).map((entry) => ({
          ...entry,
          title: `${name(entry.change.code)} : ${t(`bo.countries.sales.${entry.change.salesStatus}`)}`,
          details: entry.change.reason ? [entry.change.reason] : [],
        }))}
      />
    </div>
  );
}

function CountryForm({
  code,
  profile,
  onDone,
}: {
  readonly code: string;
  readonly profile: Profile | undefined;
  readonly onDone: () => void;
}) {
  const { t } = useI18n();
  const { name } = useCountries();
  const { csrfToken } = useStaff();
  const [sales, setSales] = useState<Sales>(profile?.salesStatus ?? 'quote_only');
  const [rules, setRules] = useState<readonly string[]>(profile?.requiredRuleTypes ?? RULES);
  const [incoterms, setIncoterms] = useState<readonly string[]>(profile?.incoterms ?? ['DAP']);
  const [currencies, setCurrencies] = useState(profile?.currencies.join(', ') ?? '');
  const [documents, setDocuments] = useState(profile?.requiredDocuments.join('\n') ?? '');
  const [taxId, setTaxId] = useState(profile?.taxIdRequired ?? false);
  const [reason, setReason] = useState('');
  const form = useSave();
  const toggle = (list: readonly string[], value: string, on: boolean) =>
    on ? [...list, value] : list.filter((entry) => entry !== value);

  return (
    <Section title={name(code)}>
      <form
        noValidate
        className="flex max-w-2xl flex-col gap-4"
        onSubmit={form.submit(async () => {
          await api('admin/compliance/country-changes', {
            body: {
              code,
              salesStatus: sales,
              requiredRuleTypes: rules,
              incoterms,
              currencies: currencies
                .split(',')
                .map((value) => value.trim().toUpperCase())
                .filter(Boolean),
              requiredDocuments: documents
                .split('\n')
                .map((value) => value.trim())
                .filter(Boolean),
              taxIdRequired: taxId,
              reason: reason.trim() || null,
              expectedRevision: profile?.revision ?? 0,
            },
            csrf: csrfToken,
          });
          onDone();
        })}
      >
        <Select
          emptyLabel={t('common.noOptions')}
          label={t('bo.countries.sales')}
          placeholder={t('admin.rules.field.choose')}
          value={sales}
          onChange={(value) => setSales(value as Sales)}
          options={SALES.map((value) => ({ value, label: t(`bo.countries.sales.${value}`) }))}
        />
        <fieldset className="m-0 flex flex-wrap gap-4 border-0 p-0">
          <legend className="mb-2 text-sm font-medium">{t('bo.countries.rules')}</legend>
          {RULES.map((rule) => (
            <Checkbox
              key={rule}
              label={t(`bo.countries.${rule}`)}
              checked={rules.includes(rule)}
              onChange={(on) => setRules(toggle(rules, rule, on))}
            />
          ))}
        </fieldset>
        <fieldset className="m-0 flex flex-wrap gap-4 border-0 p-0">
          <legend className="mb-2 text-sm font-medium">{t('bo.countries.incoterms')}</legend>
          {INCOTERMS.map((term) => (
            <Checkbox
              key={term}
              label={term}
              checked={incoterms.includes(term)}
              onChange={(on) => setIncoterms(toggle(incoterms, term, on))}
            />
          ))}
        </fieldset>
        <Input
          label={t('bo.countries.currencies')}
          placeholder={t('bo.countries.currencies.placeholder')}
          value={currencies}
          onChange={setCurrencies}
        />
        <Textarea
          rows={3}
          label={t('bo.countries.documents')}
          placeholder={t('bo.countries.documents.placeholder')}
          value={documents}
          onChange={setDocuments}
        />
        <Checkbox label={t('bo.countries.taxId')} checked={taxId} onChange={setTaxId} />
        <Input
          maxLength={500}
          label={t('bo.countries.reason')}
          placeholder={t('bo.countries.reason.placeholder')}
          value={reason}
          onChange={setReason}
        />
        <Button
          type="submit"
          className="self-start"
          disabled={form.pending || rules.length === 0 || (sales === 'blocked' && !reason.trim())}
        >
          {t('bo.countries.request')}
        </Button>
        <Feedback error={form.error} saved={form.saved} />
      </form>
    </Section>
  );
}
