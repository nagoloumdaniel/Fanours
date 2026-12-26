'use client';

import {
  CALCULATION_MODES,
  CERTAINTY_LEVELS,
  RULE_TYPES,
  TAXABLE_BASES,
  type TradeRuleVersion,
} from '@fanours/compliance';
import { formatDate, useI18n } from '@fanours/i18n';
import { Badge, Button, Input, Select } from '@fanours/ui';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useCountries } from '@/lib/countries';
import { useSubmit } from '@/lib/forms';
import { DISPLAY_CURRENCIES, useResource } from '@/lib/shop';
import { FormError } from '../auth/parts';
import { Failed, Loading } from '../shop/states';
import { ConfirmAction, Empty, FilterBar, FourEyes, PageTitle } from './common';
import { useStaff } from './context';
import type { Approval, RuleChange } from './types';

type Version = Omit<TradeRuleVersion, 'validFrom' | 'validTo' | 'sourceConsultedAt'> & {
  readonly versionNo: number;
  readonly validFrom: string;
  readonly validTo: string | null;
  readonly sourceUrl: string;
  readonly sourceTitle: string;
};

interface Rule {
  readonly id: string;
  readonly key: string;
  readonly ruleType: (typeof RULE_TYPES)[number];
  readonly isActive: boolean;
  readonly versions: readonly Version[];
}

type Target = { readonly kind: 'new' } | { readonly kind: 'version'; readonly rule: Rule };

export function RulesPage() {
  const { locale, t } = useI18n();
  const { options, name } = useCountries();
  const { can, csrfToken } = useStaff();
  const [country, setCountry] = useState('');
  const [search, setSearch] = useState('');
  const [target, setTarget] = useState<Target | null>(null);
  const [sent, setSent] = useState(false);
  const rules = useResource<Rule[]>(country ? `admin/compliance/rules?country=${country}` : null);
  const changes = useResource<Approval<RuleChange>[]>('admin/compliance/changes');
  const reload = () => {
    rules.reload();
    changes.reload();
  };
  const day = (value: string) => formatDate(new Date(value), locale, { dateStyle: 'medium' });
  const needle = search.trim().toLowerCase();
  const shown = (rules.data ?? []).filter((rule) => rule.key.toLowerCase().includes(needle));
  const ruleName = (change: RuleChange) =>
    change.key ?? rules.data?.find((rule) => rule.id === change.ruleId)?.key ?? change.ruleId ?? '';
  const describe = ({ countryCode, version }: RuleChange) =>
    [
      countryCode ? name(countryCode) : '',
      version ? `${version.sourceTitle} (${version.sourceAuthority})` : '',
      version && version.rateBps !== null
        ? t('admin.rules.rate', { value: `${version.rateBps / 100} %` })
        : '',
      version?.sourceUrl ?? '',
    ].filter(Boolean);

  return (
    <div className="flex max-w-4xl flex-col gap-8">
      <PageTitle title={t('admin.nav.rules')}>
        <p className="m-0 text-muted">{t('admin.rules.intro')}</p>
      </PageTitle>
      {changes.code ? (
        <Failed code={changes.code} onRetry={changes.reload} />
      ) : (
        <FourEyes
          title="admin.rules.pending"
          path="admin/compliance/changes"
          canApprove={can('customs_rule:approve')}
          canExecute={can('customs_rule:update')}
          onDone={reload}
          changes={(changes.data ?? []).map((entry) => ({
            ...entry,
            title: t(`admin.rules.action.${entry.change.action}`, {
              name: ruleName(entry.change),
            }),
            details: describe(entry.change),
          }))}
        />
      )}
      {sent && (
        <p role="status" className="m-0 rounded-md bg-success-bg px-3 py-2 text-sm text-success">
          {t('admin.fourEyes.sent')}
        </p>
      )}
      <FilterBar search={search} onSearch={setSearch}>
        <Select
          emptyLabel={t('common.noOptions')}
          label={t('admin.filter.country')}
          placeholder={t('admin.filter.country.placeholder')}
          value={country}
          onChange={(next) => {
            setCountry(next);
            setTarget(null);
          }}
          options={options}
        />
      </FilterBar>

      {!country ? (
        <p className="m-0 text-muted">{t('admin.rules.choose')}</p>
      ) : rules.code ? (
        <Failed code={rules.code} onRetry={rules.reload} />
      ) : !rules.data || rules.loading ? (
        <Loading />
      ) : (
        <>
          {can('customs_rule:create') && !target && (
            <Button className="self-start" onClick={() => setTarget({ kind: 'new' })}>
              {t('admin.rules.new')}
            </Button>
          )}
          {target && (
            <RuleForm
              key={target.kind === 'new' ? 'new' : target.rule.id}
              country={country}
              target={target}
              onCancel={() => setTarget(null)}
              onSent={() => {
                setTarget(null);
                setSent(true);
                reload();
              }}
            />
          )}
          {shown.length === 0 ? (
            <Empty />
          ) : (
            <ul className="m-0 flex list-none flex-col gap-3 p-0">
              {shown.map((rule) => (
                <li
                  key={rule.id}
                  className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-4"
                >
                  <h2 className="m-0 text-base break-all">{rule.key}</h2>
                  <div className="flex flex-wrap gap-2">
                    <Badge>{t(`admin.rules.type.${rule.ruleType}`)}</Badge>
                    {!rule.isActive && <Badge tone="warning">{t('admin.rules.inactive')}</Badge>}
                  </div>
                  <ul className="m-0 flex list-none flex-col gap-2 p-0">
                    {rule.versions.map((version) => (
                      <li key={version.id} className="border-t border-line pt-2 text-sm">
                        <p className="m-0">
                          {t('admin.rules.version', {
                            number: version.versionNo,
                            from: day(version.validFrom),
                          })}
                          {version.validTo
                            ? ` ${t('admin.rules.until', { to: day(version.validTo) })}`
                            : ''}{' '}
                          · {t(`import.certainty.${version.certainty}`)}
                        </p>
                        {version.rateBps !== null && (
                          <p className="m-0">
                            {t('admin.rules.rate', { value: `${version.rateBps / 100} %` })}
                          </p>
                        )}
                        <a
                          href={version.sourceUrl}
                          rel="noreferrer noopener"
                          target="_blank"
                          className="inline-flex min-h-11 items-center break-all text-ink underline"
                        >
                          {t('admin.rules.source')} : {version.sourceTitle}
                        </a>
                      </li>
                    ))}
                  </ul>
                  {rule.isActive && can('customs_rule:create') && (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setTarget({ kind: 'version', rule })}
                      >
                        {t('admin.rules.newVersion')}
                      </Button>
                      <ConfirmAction
                        label={t('admin.rules.retire')}
                        description={t('admin.rules.retire.description')}
                        onConfirm={async () => {
                          await api('admin/compliance/changes', {
                            body: { action: 'retire_rule', ruleId: rule.id },
                            csrf: csrfToken,
                          });
                          setSent(true);
                          changes.reload();
                        }}
                      />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

const BLANK = {
  key: '',
  ruleType: '',
  calculationMode: '',
  taxableBase: 'goods',
  rateBps: '',
  amountMinor: '',
  thresholdMinor: '',
  currency: '',
  validFrom: '',
  validTo: '',
  certainty: '',
  sourceUrl: '',
  sourceAuthority: '',
  sourceTitle: '',
  sourceConsultedAt: '',
  note: '',
};
type Draft = typeof BLANK;

const isDay = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
const isCount = (value: string) => value === '' || /^\d{1,12}$/.test(value);

/** Mêmes règles que l'API, qui reste seule juge. */
function wrongFields(draft: Draft, creating: boolean): ReadonlySet<keyof Draft> {
  const wrong = new Set<keyof Draft>();
  if (creating && !/^[a-z0-9][a-z0-9_-]{2,79}$/.test(draft.key)) wrong.add('key');
  if (creating && !draft.ruleType) wrong.add('ruleType');
  for (const name of ['calculationMode', 'certainty', 'sourceAuthority', 'sourceTitle'] as const) {
    if (!draft[name].trim()) wrong.add(name);
  }
  for (const name of ['rateBps', 'amountMinor', 'thresholdMinor'] as const) {
    if (!isCount(draft[name])) wrong.add(name);
  }
  if (!isDay(draft.validFrom)) wrong.add('validFrom');
  if (draft.validTo && !isDay(draft.validTo)) wrong.add('validTo');
  if (!isDay(draft.sourceConsultedAt)) wrong.add('sourceConsultedAt');
  if (!/^https:\/\/\S+\.\S+/.test(draft.sourceUrl)) wrong.add('sourceUrl');
  return wrong;
}

function RuleForm({
  country,
  target,
  onCancel,
  onSent,
}: {
  readonly country: string;
  readonly target: Target;
  readonly onCancel: () => void;
  readonly onSent: () => void;
}) {
  const { t } = useI18n();
  const { csrfToken } = useStaff();
  const [draft, setDraft] = useState<Draft>(BLANK);
  const [wrong, setWrong] = useState<ReadonlySet<keyof Draft>>(new Set());
  const form = useSubmit();
  const creating = target.kind === 'new';

  const send = form.submit(async () => {
    const found = wrongFields(draft, creating);
    setWrong(found);
    if (found.size > 0) return;
    const number = (value: string) => (value === '' ? null : Number(value));
    const instant = (value: string) => (value === '' ? null : `${value}T00:00:00.000Z`);
    const version = {
      validFrom: instant(draft.validFrom),
      validTo: instant(draft.validTo),
      calculationMode: draft.calculationMode,
      taxableBase: draft.taxableBase,
      rateBps: number(draft.rateBps),
      amountMinor: number(draft.amountMinor),
      thresholdMinor: number(draft.thresholdMinor),
      currency: draft.currency || null,
      certainty: draft.certainty,
      note: draft.note.trim() || null,
      sourceUrl: draft.sourceUrl.trim(),
      sourceAuthority: draft.sourceAuthority.trim(),
      sourceTitle: draft.sourceTitle.trim(),
      sourceConsultedAt: draft.sourceConsultedAt,
    };
    await api('admin/compliance/changes', {
      body: creating
        ? {
            action: 'create_rule',
            key: draft.key,
            countryCode: country,
            ruleType: draft.ruleType,
            scope: 'global',
            version,
          }
        : {
            action: 'add_version',
            ruleId: target.rule.id,
            expectedVersion: Math.max(...target.rule.versions.map((v) => v.versionNo)),
            version,
          },
      csrf: csrfToken,
    });
    onSent();
  });

  const field = (name: keyof Draft, label: string, placeholder: string, max = 200) => (
    <Input
      maxLength={max}
      label={label}
      placeholder={placeholder}
      value={draft[name]}
      onChange={(value) => setDraft((old) => ({ ...old, [name]: value }))}
      {...(wrong.has(name) ? { error: t('admin.invalid') } : {})}
    />
  );
  const choice = (
    name: keyof Draft,
    label: string,
    choices: ReadonlyArray<{ value: string; label: string }>,
  ) => (
    <Select
      emptyLabel={t('common.noOptions')}
      label={label}
      placeholder={t('admin.rules.field.choose')}
      value={draft[name]}
      onChange={(value) => setDraft((old) => ({ ...old, [name]: value }))}
      options={choices}
      {...(wrong.has(name) ? { error: t('admin.required') } : {})}
    />
  );
  const datePlaceholder = t('admin.rules.field.date.placeholder');

  return (
    <form noValidate onSubmit={send} className="grid min-w-0 gap-3 sm:grid-cols-2">
      <h2 className="m-0 text-xl sm:col-span-2">
        {creating ? t('admin.rules.new') : `${t('admin.rules.newVersion')} : ${target.rule.key}`}
      </h2>
      {creating && (
        <>
          {field('key', t('admin.rules.field.key'), t('admin.rules.field.key.placeholder'), 80)}
          {choice(
            'ruleType',
            t('admin.rules.field.type'),
            RULE_TYPES.map((value) => ({ value, label: t(`admin.rules.type.${value}`) })),
          )}
        </>
      )}
      {choice(
        'calculationMode',
        t('admin.rules.field.mode'),
        CALCULATION_MODES.map((value) => ({ value, label: t(`admin.rules.mode.${value}`) })),
      )}
      {choice(
        'taxableBase',
        t('admin.rules.field.base'),
        TAXABLE_BASES.map((value) => ({ value, label: t(`admin.rules.base.${value}`) })),
      )}
      {field('rateBps', t('admin.rules.field.rate'), t('admin.rules.field.rate.placeholder'), 6)}
      {field(
        'amountMinor',
        t('admin.rules.field.amount'),
        t('admin.rules.field.amount.placeholder'),
        12,
      )}
      {field(
        'thresholdMinor',
        t('admin.rules.field.threshold'),
        t('admin.rules.field.amount.placeholder'),
        12,
      )}
      {choice(
        'currency',
        t('admin.rules.field.currency'),
        DISPLAY_CURRENCIES.map((value) => ({ value, label: value })),
      )}
      {field('validFrom', t('admin.rules.field.from'), datePlaceholder, 10)}
      {field('validTo', t('admin.rules.field.to'), datePlaceholder, 10)}
      {choice(
        'certainty',
        t('admin.rules.field.certainty'),
        CERTAINTY_LEVELS.map((value) => ({ value, label: t(`import.certainty.${value}`) })),
      )}
      {field(
        'sourceUrl',
        t('admin.rules.field.sourceUrl'),
        t('admin.rules.field.sourceUrl.placeholder'),
        500,
      )}
      {field(
        'sourceAuthority',
        t('admin.rules.field.authority'),
        t('admin.rules.field.authority.placeholder'),
      )}
      {field(
        'sourceTitle',
        t('admin.rules.field.sourceTitle'),
        t('admin.rules.field.sourceTitle.placeholder'),
        300,
      )}
      {field('sourceConsultedAt', t('admin.rules.field.consulted'), datePlaceholder, 10)}
      {field('note', t('admin.rules.field.note'), t('admin.rules.field.note.placeholder'), 1000)}
      <div className="flex flex-col gap-3 sm:col-span-2">
        {wrong.size > 0 && <FormError message={t('admin.invalid')} />}
        <FormError message={form.error} />
        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={form.pending}>
            {t('admin.rules.submit')}
          </Button>
          <Button variant="secondary" onClick={onCancel}>
            {t('common.cancel')}
          </Button>
        </div>
      </div>
    </form>
  );
}
