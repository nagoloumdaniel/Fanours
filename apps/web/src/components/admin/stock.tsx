'use client';

import { useI18n } from '@fanours/i18n';
import { Button, Checkbox, Input, Select, StatusPill, Table } from '@fanours/ui';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useCountries } from '@/lib/countries';
import { query, useFormats, useResource } from '@/lib/shop';
import { Failed } from '../shop/states';
import { ConfirmAction, Empty, FilterBar, PageTitle } from './common';
import { useStaff } from './context';
import { Feedback, useSave } from './form';
import { Section } from './order-detail';

export interface Level {
  readonly id: string;
  readonly variantId: string;
  readonly warehouseId: string;
  readonly warehouse: string;
  readonly sku: string;
  readonly name: string | null;
  readonly onHand: number;
  readonly reserved: number;
  readonly safetyStock: number;
  readonly reorderPoint: number;
  readonly available: number;
  readonly low: boolean;
}

interface Warehouse {
  readonly id: string;
  readonly code: string;
  readonly name: string;
}

export function StockAdminPage() {
  const { t } = useI18n();
  const { can } = useStaff();
  const [search, setSearch] = useState('');
  const [warehouseId, setWarehouse] = useState('');
  const [low, setLow] = useState(false);
  const [cursors, setCursors] = useState<string[]>([]);
  const [chosen, setChosen] = useState<string>();
  const warehouses = useResource<Warehouse[]>('admin/warehouses');
  const found = useResource<{ items: Level[]; next: string | null }>(
    `admin/stock/levels?${query({
      q: /^[A-Za-z0-9_-]{1,64}$/.test(search.trim()) ? search.trim() : undefined,
      warehouseId: warehouseId || undefined,
      low: low ? 'true' : undefined,
      after: cursors.at(-1),
    })}`,
  );
  const rows = found.data?.items ?? [];
  const selected = rows.find((row) => row.id === chosen);
  const places = (warehouses.data ?? []).map((w) => ({
    value: w.id,
    label: `${w.code} · ${w.name}`,
  }));

  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={t('bo.nav.stock')} />
      <FilterBar
        search={search}
        onSearch={(value) => {
          setSearch(value);
          setCursors([]);
        }}
      >
        <Select
          emptyLabel={t('common.noOptions')}
          label={t('bo.stock.warehouse')}
          placeholder={t('admin.filter.all')}
          value={warehouseId}
          onChange={(value) => {
            setWarehouse(value);
            setCursors([]);
          }}
          options={[{ value: '', label: t('admin.filter.all') }, ...places]}
        />
        <div className="flex items-end">
          <Checkbox
            id="low-only"
            label={t('bo.stock.lowOnly')}
            checked={low}
            onChange={(checked) => {
              setLow(checked);
              setCursors([]);
            }}
          />
        </div>
      </FilterBar>
      {found.code ? (
        <Failed code={found.code} onRetry={found.reload} />
      ) : (
        <Table
          caption={t('bo.nav.stock')}
          loading={!found.data}
          rows={rows}
          getRowKey={(row) => row.id}
          empty={<Empty />}
          columns={[
            {
              key: 'item',
              header: t('bo.stock.item'),
              render: (row) => (
                <span className="break-words">
                  {row.name ?? row.sku} <span className="text-muted">({row.sku})</span>
                </span>
              ),
            },
            { key: 'warehouse', header: t('bo.stock.warehouse'), render: (row) => row.warehouse },
            { key: 'onHand', header: t('bo.stock.onHand'), align: 'end', render: (r) => r.onHand },
            {
              key: 'reserved',
              header: t('bo.stock.reserved'),
              align: 'end',
              render: (row) => row.reserved,
            },
            {
              key: 'available',
              header: t('bo.stock.available'),
              align: 'end',
              render: (row) => row.available,
            },
            {
              key: 'status',
              header: t('admin.column.status'),
              render: (row) => (
                <StatusPill
                  tone={row.low ? 'warning' : 'success'}
                  label={t(row.low ? 'bo.stock.low' : 'bo.stock.ok')}
                />
              ),
            },
            {
              key: 'actions',
              header: t('bo.orders.actions'),
              render: (row) => (
                <Button variant="secondary" size="sm" onClick={() => setChosen(row.id)}>
                  {t('bo.stock.manage')}
                </Button>
              ),
            },
          ]}
        />
      )}
      <div className="flex gap-2">
        {cursors.length > 0 && (
          <Button variant="secondary" onClick={() => setCursors(cursors.slice(0, -1))}>
            {t('common.previous')}
          </Button>
        )}
        {found.data?.next && (
          <Button variant="secondary" onClick={() => setCursors([...cursors, found.data!.next!])}>
            {t('common.next')}
          </Button>
        )}
      </div>
      {selected && <ItemPanel key={selected.id} item={selected} onSaved={found.reload} />}
      {can('stock:update') && (
        <>
          <Movement places={places} onSaved={found.reload} />
          <NewWarehouse onSaved={warehouses.reload} />
        </>
      )}
      <Counts places={places} />
    </div>
  );
}

function ItemPanel({ item, onSaved }: { readonly item: Level; readonly onSaved: () => void }) {
  const { t } = useI18n();
  const { date } = useFormats();
  const { can, csrfToken } = useStaff();
  const form = useSave();
  const [safety, setSafety] = useState(String(item.safetyStock));
  const [reorder, setReorder] = useState(String(item.reorderPoint));
  const movements = useResource<
    { id: string; kind: string; qty: number; reason: string; at: string }[]
  >(`admin/stock/items/${item.id}/movements`);

  const save = form.submit(async () => {
    await api(`admin/stock/items/${item.id}/thresholds`, {
      method: 'PUT',
      body: { safetyStock: Number(safety), reorderPoint: Number(reorder) },
      csrf: csrfToken,
    });
    onSaved();
  });

  return (
    <Section title={`${item.sku} · ${item.warehouse}`}>
      {can('stock:update') && (
        <form onSubmit={save} className="grid items-end gap-3 sm:grid-cols-3">
          <Input
            label={t('bo.stock.safety')}
            placeholder="0"
            inputMode="numeric"
            value={safety}
            onChange={setSafety}
          />
          <Input
            label={t('bo.stock.reorder')}
            placeholder="20"
            inputMode="numeric"
            value={reorder}
            onChange={setReorder}
          />
          <div>
            <Button type="submit" variant="secondary" loading={form.pending}>
              {t('bo.stock.saveThresholds')}
            </Button>
          </div>
        </form>
      )}
      <Feedback error={form.error} saved={form.saved} />
      <h3 className="m-0 text-base">{t('bo.stock.movements')}</h3>
      {movements.data?.length === 0 && (
        <p className="m-0 text-sm text-muted">{t('bo.stock.noMovement')}</p>
      )}
      <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
        {(movements.data ?? []).map((move) => (
          <li key={move.id} className="break-words">
            {date(move.at)} · {t(`bo.stock.kind.${move.kind as 'adjust'}`)} · {move.qty} ·{' '}
            {move.reason}
          </li>
        ))}
      </ul>
    </Section>
  );
}

type Places = { value: string; label: string }[];

function Movement({ places, onSaved }: { readonly places: Places; readonly onSaved: () => void }) {
  const { t } = useI18n();
  const { csrfToken } = useStaff();
  const form = useSave({ not_found: 'bo.stock.skuUnknown' });
  const [warehouseId, setWarehouse] = useState('');
  const [sku, setSku] = useState('');
  const [delta, setDelta] = useState('');
  const [reason, setReason] = useState('');
  // Même clé tant que la saisie n'a pas abouti : un double envoi ne compte qu'une fois.
  const [key, setKey] = useState(() => crypto.randomUUID());

  const send = form.submit(async () => {
    const variant = await api<{ id: string }>(
      `admin/stock/variants/${encodeURIComponent(sku.trim())}`,
    );
    await api('admin/stock/adjustments', {
      body: {
        variantId: variant.id,
        warehouseId,
        delta: Number(delta),
        reason,
        idempotencyKey: key,
      },
      csrf: csrfToken,
    });
    setKey(crypto.randomUUID());
    setDelta('');
    onSaved();
  });

  return (
    <Section title={t('bo.stock.adjust')}>
      <form onSubmit={send} className="flex flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Select
            emptyLabel={t('common.noOptions')}
            label={t('bo.stock.warehouse')}
            placeholder={t('bo.stock.warehouse')}
            value={warehouseId}
            onChange={setWarehouse}
            options={places}
          />
          <Input
            label={t('bo.product.variantSku')}
            placeholder={t('bo.product.skuPlaceholder')}
            value={sku}
            onChange={setSku}
          />
          <Input label={t('bo.stock.delta')} placeholder="50" value={delta} onChange={setDelta} />
          <Input
            label={t('bo.stock.reason')}
            placeholder={t('bo.stock.reasonPlaceholder')}
            value={reason}
            onChange={setReason}
            maxLength={200}
          />
        </div>
        <div>
          <Button
            type="submit"
            variant="primary"
            loading={form.pending}
            disabled={!warehouseId || !sku || !Number(delta) || reason.trim().length < 3}
          >
            {t('bo.stock.apply')}
          </Button>
        </div>
        <Feedback error={form.error} saved={form.saved} />
      </form>
    </Section>
  );
}

function NewWarehouse({ onSaved }: { readonly onSaved: () => void }) {
  const { t } = useI18n();
  const { csrfToken } = useStaff();
  const { options: countries } = useCountries();
  const form = useSave();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [country, setCountry] = useState('');

  const send = form.submit(async () => {
    await api('admin/warehouses', { body: { code, name, country }, csrf: csrfToken });
    setCode('');
    setName('');
    onSaved();
  });

  return (
    <Section title={t('bo.stock.warehouseNew')}>
      <form onSubmit={send} className="grid items-end gap-3 sm:grid-cols-2">
        <Input label={t('bo.stock.code')} placeholder="GZ-1" value={code} onChange={setCode} />
        <Input
          label={t('bo.stock.warehouseName')}
          placeholder="Guangzhou"
          value={name}
          onChange={setName}
        />
        <Select
          emptyLabel={t('common.noOptions')}
          label={t('admin.column.country')}
          placeholder={t('admin.column.country')}
          value={country}
          onChange={setCountry}
          options={countries}
        />
        <div>
          <Button
            type="submit"
            variant="secondary"
            loading={form.pending}
            disabled={!code || !name || !country}
          >
            {t('bo.stock.warehouseNew')}
          </Button>
        </div>
        <Feedback error={form.error} saved={form.saved} />
      </form>
    </Section>
  );
}

interface Count {
  readonly id: string;
  readonly warehouse: string;
  readonly status: 'open' | 'closed';
  readonly startedAt: string;
}

function Counts({ places }: { readonly places: Places }) {
  const { t } = useI18n();
  const { date } = useFormats();
  const { can, csrfToken } = useStaff();
  const form = useSave();
  const found = useResource<Count[]>('admin/stock/counts');
  const [warehouseId, setWarehouse] = useState('');
  const [chosen, setChosen] = useState<string>();

  const start = form.submit(async () => {
    const created = await api<{ id: string }>('admin/stock/counts', {
      body: { warehouseId },
      csrf: csrfToken,
    });
    setChosen(created.id);
    found.reload();
  });

  return (
    <Section title={t('bo.stock.counts')}>
      <p className="m-0 text-sm text-muted">{t('bo.stock.countsHint')}</p>
      {can('stock:update') && (
        <form onSubmit={start} className="grid items-end gap-3 sm:grid-cols-2">
          <Select
            emptyLabel={t('common.noOptions')}
            label={t('bo.stock.warehouse')}
            placeholder={t('bo.stock.warehouse')}
            value={warehouseId}
            onChange={setWarehouse}
            options={places}
          />
          <div>
            <Button
              type="submit"
              variant="secondary"
              loading={form.pending}
              disabled={!warehouseId}
            >
              {t('bo.stock.startCount')}
            </Button>
          </div>
        </form>
      )}
      <Feedback error={form.error} />
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {(found.data ?? []).map((count) => (
          <li key={count.id} className="flex flex-wrap items-center gap-3 text-sm">
            <StatusPill
              tone={count.status === 'open' ? 'warning' : 'neutral'}
              label={t(`bo.stock.${count.status}`)}
            />
            <span>
              {count.warehouse} · {date(count.startedAt)}
            </span>
            <Button variant="ghost" size="sm" onClick={() => setChosen(count.id)}>
              {t('bo.stock.manage')}
            </Button>
          </li>
        ))}
      </ul>
      {chosen && <CountSheet key={chosen} id={chosen} onClosed={found.reload} />}
    </Section>
  );
}

function CountSheet({ id, onClosed }: { readonly id: string; readonly onClosed: () => void }) {
  const { t } = useI18n();
  const { can, csrfToken } = useStaff();
  const form = useSave();
  const found = useResource<{
    status: 'open' | 'closed';
    lines: { itemId: string; sku: string; expected: number; counted: number }[];
    items: { id: string; sku: string }[];
  }>(`admin/stock/counts/${id}`);
  const [itemId, setItem] = useState('');
  const [counted, setCounted] = useState('');
  const data = found.data;
  if (found.code) return <Failed code={found.code} onRetry={found.reload} />;
  if (!data) return null;
  const open = data.status === 'open' && can('stock:update');

  const record = form.submit(async () => {
    await api(`admin/stock/counts/${id}/lines`, {
      method: 'PUT',
      body: { itemId, counted: Number(counted) },
      csrf: csrfToken,
    });
    setCounted('');
    found.reload();
  });

  return (
    <div className="flex flex-col gap-3">
      {open && (
        <form onSubmit={record} className="grid items-end gap-3 sm:grid-cols-3">
          <Select
            emptyLabel={t('common.noOptions')}
            label={t('bo.stock.item')}
            placeholder={t('bo.stock.item')}
            value={itemId}
            onChange={setItem}
            options={data.items.map((item) => ({ value: item.id, label: item.sku }))}
          />
          <Input
            label={t('bo.stock.counted')}
            placeholder="48"
            inputMode="numeric"
            value={counted}
            onChange={setCounted}
          />
          <div>
            <Button
              type="submit"
              variant="secondary"
              loading={form.pending}
              disabled={!itemId || !/^\d+$/.test(counted)}
            >
              {t('bo.stock.record')}
            </Button>
          </div>
        </form>
      )}
      <Feedback error={form.error} />
      <Table
        caption={t('bo.stock.counts')}
        rows={data.lines}
        getRowKey={(line) => line.itemId}
        empty={<Empty />}
        columns={[
          { key: 'sku', header: t('bo.stock.item'), render: (line) => line.sku },
          {
            key: 'expected',
            header: t('bo.stock.expected'),
            align: 'end',
            render: (line) => line.expected,
          },
          {
            key: 'counted',
            header: t('bo.stock.counted'),
            align: 'end',
            render: (line) => line.counted,
          },
          {
            key: 'gap',
            header: t('bo.stock.gap'),
            align: 'end',
            render: (line) => line.counted - line.expected,
          },
        ]}
      />
      {open && (
        <div>
          <ConfirmAction
            label={t('bo.stock.close')}
            onConfirm={async () => {
              await api(`admin/stock/counts/${id}/close`, { body: {}, csrf: csrfToken });
              found.reload();
              onClosed();
            }}
          />
        </div>
      )}
    </div>
  );
}
