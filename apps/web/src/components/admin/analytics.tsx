'use client';

import {
  FILTERED_GROUPS,
  KPI_DEFINITIONS,
  KPI_GROUPS,
  type KpiDefinition,
  type KpiGroup,
  type KpiReason,
} from '@fanours/domain';
import { formatNumber, useI18n, type MessageKey } from '@fanours/i18n';
import { Input, KpiCard, Select, TrendChart } from '@fanours/ui';
import {
  FileText,
  Landmark,
  LifeBuoy,
  Plug,
  Route,
  ShoppingBag,
  Wallet,
  Warehouse,
  type LucideIcon,
} from 'lucide-react';
import { useState } from 'react';
import { query, useFormats, useResource } from '@/lib/shop';
import { Failed, Loading } from '../shop/states';
import { PageTitle, Section, cardClass } from './common';

interface Value {
  readonly key: string;
  readonly currency: string | null;
  readonly value: number | null;
  readonly reason: KpiReason | null;
}
interface Product {
  readonly sku: string;
  readonly name: string;
  readonly quantity: number;
  readonly previous: number;
}
interface Overview {
  readonly computedAt: string;
  readonly values: readonly Value[];
  readonly topProducts: readonly Product[];
  readonly decliningProducts: readonly Product[];
  readonly options: {
    readonly countries: readonly string[];
    readonly currencies: readonly string[];
    readonly categories: readonly { id: string; name: string }[];
  };
}
interface Series {
  readonly currency: string;
  readonly days: readonly string[];
  readonly grossRevenue: readonly number[] | null;
  readonly cashReceived: readonly number[] | null;
  readonly ordersCreated: readonly number[];
}

const ICONS: Record<KpiGroup, LucideIcon> = {
  activity: ShoppingBag,
  revenue: Landmark,
  payments: Wallet,
  stock: Warehouse,
  quotes: FileText,
  logistics: Route,
  support: LifeBuoy,
  integrations: Plug,
};

const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

type Choice = 'country' | 'currency' | 'segment' | 'category';

export function AnalyticsPage() {
  const { locale, t } = useI18n();
  const [from, setFrom] = useState(() => ago(29));
  const [to, setTo] = useState(() => ago(0));
  const [chosen, setChosen] = useState<Record<Choice, string>>({
    country: 'all',
    currency: 'all',
    segment: 'all',
    category: 'all',
  });
  const valid =
    isDay(from) && isDay(to) && from <= to && Date.parse(to) - Date.parse(from) <= 366 * 86_400_000;
  const filter = query({
    from,
    to,
    ...Object.fromEntries(Object.entries(chosen).filter(([, value]) => value !== 'all')),
  });
  const found = useResource<Overview>(
    valid ? `admin/analytics/overview?${filter}&locale=${locale}` : null,
  );
  const series = useResource<Series>(valid ? `admin/analytics/series?${filter}` : null);
  const options = found.data?.options;
  // Le serveur retire les montants à qui ne lit pas les commandes : l'écran suit.
  const shownKeys = new Set(found.data?.values.map((v) => v.key));
  const definitions = KPI_DEFINITIONS.filter((d) => d.unit !== 'money' || shownKeys.has(d.key));
  const amounts = definitions.some((d) => d.unit === 'money');

  const select = (name: Choice, values: readonly { value: string; label: string }[]) => (
    <Select
      label={t(`kpi.${name}`)}
      placeholder={t('kpi.all')}
      emptyLabel={t('common.noOptions')}
      value={chosen[name]}
      onChange={(value) => setChosen((before) => ({ ...before, [name]: value }))}
      options={[{ value: 'all', label: t('kpi.all') }, ...values]}
    />
  );
  const plain = (values: readonly string[] = []) =>
    values.map((value) => ({ value, label: value }));

  return (
    <div className="flex flex-col gap-8">
      <PageTitle title={t('kpi.nav')} />
      <Section title={t('kpi.filters')}>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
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
          {select('country', plain(options?.countries))}
          {select('currency', plain(options?.currencies))}
          {select('segment', [
            { value: 'b2b', label: 'B2B' },
            { value: 'b2c', label: 'B2C' },
          ])}
          {select(
            'category',
            (options?.categories ?? []).map((c) => ({ value: c.id, label: c.name })),
          )}
        </div>
        <p className="m-0 text-sm text-muted">
          {t('kpi.scope.hint')} {amounts && t('kpi.currency.hint')}
        </p>
        {!valid && (
          <p role="alert" className="m-0 text-sm text-error">
            {t('bo.date.invalid')}
          </p>
        )}
      </Section>

      {!valid ? null : found.code ? (
        <Failed code={found.code} onRetry={found.reload} />
      ) : !found.data ? (
        <Loading />
      ) : (
        <>
          <p className="m-0 text-sm text-muted">
            {t('kpi.computedAt', { date: new Date(found.data.computedAt).toLocaleString(locale) })}
          </p>
          {KPI_GROUPS.map((group) => (
            <Group key={group} group={group} values={found.data!.values} />
          ))}
        </>
      )}

      {valid && (
        <Section title={t('kpi.trends')}>
          {series.code ? (
            <Failed code={series.code} onRetry={series.reload} />
          ) : !series.data ? (
            <Loading />
          ) : (
            <Trends data={series.data} />
          )}
        </Section>
      )}

      {found.data && (
        <>
          <Products title="kpi.products.top" rows={found.data.topProducts} />
          <Products title="kpi.products.declining" rows={found.data.decliningProducts} />
        </>
      )}
      <Definitions definitions={definitions} />
    </div>
  );
}

function Group({ group, values }: { readonly group: KpiGroup; readonly values: readonly Value[] }) {
  const { locale, t } = useI18n();
  const { money } = useFormats();
  const Icon = ICONS[group];
  const shown = (definition: KpiDefinition, { value, currency }: Value) => {
    if (value === null) return t('bo.unavailable');
    if (definition.unit === 'money') return money(value, currency!);
    if (definition.unit === 'percent') {
      return formatNumber(value / 100, locale, { style: 'percent', maximumFractionDigits: 2 });
    }
    if (definition.unit === 'count') return formatNumber(value, locale);
    return formatNumber(value, locale, {
      style: 'unit',
      unit: definition.unit === 'hours' ? 'hour' : 'day',
    });
  };
  return (
    <Section title={t(`kpi.group.${group}`)}>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {KPI_DEFINITIONS.filter((d) => d.group === group).flatMap((definition) =>
          values
            .filter((v) => v.key === definition.key)
            .map((entry) => (
              <div
                key={`${definition.key}-${entry.currency}`}
                data-testid={`kpi-${definition.key}`}
              >
                <KpiCard
                  icon={<Icon className="size-5" />}
                  label={[
                    t(`kpi.${definition.key}` as MessageKey),
                    definition.unit === 'percent' ? entry.currency : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  value={shown(definition, entry)}
                  {...(entry.reason
                    ? {
                        hint: t('kpi.unavailable', {
                          reason: t(`kpi.reason.${entry.reason}`),
                        }),
                      }
                    : {})}
                />
              </div>
            )),
        )}
      </div>
    </Section>
  );
}

function Trends({ data }: { readonly data: Series }) {
  const { locale, t } = useI18n();
  const { money } = useFormats();
  const serie = (key: string, points: readonly number[]) => ({
    key,
    label: t(`kpi.${key}` as MessageKey),
    points,
  });
  return (
    <div className={`grid gap-4 ${data.grossRevenue ? 'xl:grid-cols-2' : ''}`}>
      {/* Deux graphiques : montants et nombres ne partagent pas un axe. */}
      {data.grossRevenue && (
        <TrendChart
          caption={t('kpi.chart.amounts', { currency: data.currency })}
          days={data.days}
          dayLabel={t('kpi.chart.day')}
          series={[
            serie('gross_revenue', data.grossRevenue),
            ...(data.cashReceived ? [serie('cash_received', data.cashReceived)] : []),
          ]}
          format={(value) => money(value, data.currency)}
        />
      )}
      <TrendChart
        caption={t('kpi.chart.orders')}
        days={data.days}
        dayLabel={t('kpi.chart.day')}
        series={[serie('orders_created', data.ordersCreated)]}
        format={(value) => formatNumber(value, locale)}
      />
    </div>
  );
}

function Products({
  title,
  rows,
}: {
  readonly title: 'kpi.products.top' | 'kpi.products.declining';
  readonly rows: readonly Product[];
}) {
  const { t } = useI18n();
  return (
    <Section title={t(title)}>
      {rows.length === 0 ? (
        <p className="m-0 text-muted">{t('bo.none')}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {rows.map((row) => (
            <li key={row.sku} className={cardClass}>
              <p className="m-0 font-semibold break-words">
                {row.name} · {row.sku}
              </p>
              <p className="m-0 text-sm tabular-nums">
                {t('kpi.products.quantity')} : {row.quantity} · {t('kpi.products.previous')} :{' '}
                {row.previous}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function Definitions({ definitions }: { readonly definitions: readonly KpiDefinition[] }) {
  const { t } = useI18n();
  return (
    <details className={cardClass}>
      <summary className="min-h-11 cursor-pointer content-center font-semibold">
        {t('kpi.definitions')}
      </summary>
      <dl className="m-0 flex flex-col gap-3">
        {definitions.map((definition) => (
          <div key={definition.key}>
            <dt className="font-semibold">{t(`kpi.${definition.key}` as MessageKey)}</dt>
            <dd className="m-0 text-sm break-words">
              {t(`kpi.${definition.key}.formula` as MessageKey)}
            </dd>
            <dd className="m-0 text-sm break-words text-muted">
              {definition.sources.length === 0
                ? t('kpi.definition.none')
                : [
                    definition.recognition === 'now'
                      ? t('kpi.definition.now')
                      : t('kpi.definition.date', { field: definition.recognition }),
                    t('kpi.definition.sources', { tables: definition.sources.join(', ') }),
                    FILTERED_GROUPS.includes(definition.group) ? null : t('kpi.scope.hint'),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
            </dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
