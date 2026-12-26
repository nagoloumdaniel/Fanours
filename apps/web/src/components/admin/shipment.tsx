'use client';

import { SHIPMENT_STATUSES, type OrderStatus } from '@fanours/domain';
import { useI18n } from '@fanours/i18n';
import { Button, Input, Select, StatusPill, TrackingTimeline, buttonClass } from '@fanours/ui';
import { Download, Upload } from 'lucide-react';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { api, ApiFailure } from '@/lib/api';
import { useCountries } from '@/lib/countries';
import { useSubmit } from '@/lib/forms';
import { pathFor } from '@/lib/locale';
import { useFormats, useResource } from '@/lib/shop';
import type { OrderLineRef, TrackedShipment } from '@/lib/shop-types';
import { FormError } from '../auth/parts';
import { Failed, Loading } from '../shop/states';
import { ConfirmAction, PageTitle } from './common';
import { useStaff } from './context';

interface OrderDocument {
  readonly id: string;
  readonly name: string;
  readonly reference: string;
  readonly fileName: string;
  readonly validated: boolean;
}

/** États où le dossier se complète encore. */
const PREPARING: readonly OrderStatus[] = ['paid', 'awaiting_review', 'confirmed', 'processing'];

interface Detail {
  readonly order: {
    readonly number: string;
    readonly status: OrderStatus;
    readonly country: string;
    readonly incoterm: string;
  };
  readonly lines: readonly OrderLineRef[];
  readonly documents: readonly OrderDocument[];
  readonly shipment: (TrackedShipment & { readonly id: string }) | null;
}

export function ShipmentPage({ id }: { readonly id: string }) {
  const { locale, t } = useI18n();
  const { date } = useFormats();
  const { name } = useCountries();
  const { can, hasRole, csrfToken } = useStaff();
  const found = useResource<Detail>(`admin/orders/${encodeURIComponent(id)}/shipment`);
  const data = found.data;

  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <Link
        href={pathFor(locale, 'admin/expeditions')}
        className={buttonClass('secondary', 'md', 'self-start')}
      >
        {t('admin.shipment.back')}
      </Link>
      {found.code ? (
        <Failed code={found.code} onRetry={found.reload} />
      ) : !data ? (
        <Loading />
      ) : (
        <>
          <PageTitle title={t('admin.shipment.title', { number: data.order.number })}>
            <div>
              <StatusPill tone="info" label={t(`order.status.${data.order.status}`)} />
            </div>
            <p className="m-0 text-sm text-muted">
              {name(data.order.country)} · {data.order.incoterm}
            </p>
          </PageTitle>
          <section aria-label={t('admin.shipment.lines')}>
            <h2 className="m-0 mb-2 text-xl">{t('admin.shipment.lines')}</h2>
            <ul className="m-0 list-none p-0">
              {data.lines.map((line) => (
                <li key={line.orderLineId} className="break-words">
                  {line.quantity} × {line.name} · {line.sku}
                </li>
              ))}
            </ul>
          </section>

          {(data.order.status === 'paid' || data.order.status === 'awaiting_review') &&
            (hasRole('order_manager', 'compliance_manager') ? (
              <div>
                <ConfirmAction
                  variant="primary"
                  label={t('admin.shipment.confirm')}
                  description={t('admin.shipment.confirm.description')}
                  onConfirm={async () => {
                    await api(`admin/orders/${id}/confirm`, { body: {}, csrf: csrfToken });
                    found.reload();
                  }}
                />
              </div>
            ) : (
              <p className="m-0 text-muted">{t('admin.shipment.confirm.role')}</p>
            ))}

          <OrderDocuments
            id={id}
            documents={data.documents}
            open={PREPARING.includes(data.order.status)}
            onDone={found.reload}
          />

          {(data.order.status === 'confirmed' || data.order.status === 'processing') &&
            (hasRole('logistics_operator') && can('order:update') ? (
              <Dispatch id={id} lines={data.lines} onDone={found.reload} />
            ) : (
              <p className="m-0 text-muted">{t('admin.shipment.dispatch.role')}</p>
            ))}

          {data.shipment && (
            <section className="flex flex-col gap-4" aria-label={t('tracking.title')}>
              <h2 className="m-0 text-xl">{t('tracking.title')}</h2>
              <p className="m-0 text-sm break-words">
                {data.shipment.carrier} · {data.shipment.trackingNumber} ·{' '}
                {t(`shipment.status.${data.shipment.status}`)}
              </p>
              {data.shipment.events.length === 0 ? (
                <p className="m-0 text-muted">{t('tracking.noEvent')}</p>
              ) : (
                <TrackingTimeline
                  label={t('tracking.history')}
                  entries={data.shipment.events.map((event) => ({
                    label: t(`shipment.status.${event.status}`),
                    at: date(event.at),
                    location: event.location,
                  }))}
                />
              )}
              {can('order:update') && (
                <>
                  <Documents id={id} />
                  {data.shipment.sandbox && (
                    <Simulate shipmentId={data.shipment.id} onDone={found.reload} />
                  )}
                </>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}

function Documents({ id }: { readonly id: string }) {
  const { locale, t } = useI18n();
  const { csrfToken } = useStaff();
  const form = useSubmit();
  const download = (kind: string) =>
    form.submit(async () => {
      const { url } = await api<{ url: string }>(`admin/orders/${id}/shipment/documents/${kind}`, {
        body: { locale },
        csrf: csrfToken,
      });
      window.location.assign(`/api${url}`);
    })();
  return (
    <div className="flex flex-wrap gap-3">
      {(['commercial_invoice', 'packing_list'] as const).map((kind) => (
        <Button
          key={kind}
          variant="secondary"
          iconStart={<Download className="size-4" />}
          disabled={form.pending}
          onClick={() => void download(kind)}
        >
          {t(`documents.kind.${kind}`)}
        </Button>
      ))}
      <FormError message={form.error} />
    </div>
  );
}

function Simulate({
  shipmentId,
  onDone,
}: {
  readonly shipmentId: string;
  readonly onDone: () => void;
}) {
  const { t } = useI18n();
  const { csrfToken } = useStaff();
  const [status, setStatus] = useState('');
  const [location, setLocation] = useState('');
  const form = useSubmit();
  const send = form.submit(async () => {
    if (!status) return;
    await api(`admin/shipments/${shipmentId}/sandbox-events`, {
      body: { status, ...(location.trim() ? { location: location.trim() } : {}) },
      csrf: csrfToken,
    });
    setStatus('');
    setLocation('');
    onDone();
  });
  return (
    <form noValidate onSubmit={send} className="flex flex-col gap-3">
      <h3 className="m-0 text-base">{t('admin.shipment.sandbox')}</h3>
      <Select
        emptyLabel={t('common.noOptions')}
        label={t('admin.shipment.sandbox.status')}
        placeholder={t('admin.rules.field.choose')}
        value={status}
        onChange={setStatus}
        options={SHIPMENT_STATUSES.map((value) => ({
          value,
          label: t(`shipment.status.${value}`),
        }))}
      />
      <Input
        maxLength={200}
        label={t('admin.shipment.sandbox.location')}
        placeholder={t('admin.shipment.sandbox.location.placeholder')}
        value={location}
        onChange={setLocation}
      />
      <FormError message={form.error} />
      <Button
        type="submit"
        variant="secondary"
        className="self-start"
        disabled={!status || form.pending}
      >
        {t('admin.shipment.sandbox.send')}
      </Button>
    </form>
  );
}

const ACCEPT = 'application/pdf,image/jpeg,image/png,image/webp';

/** Un justificatif est un fichier, validé par une autre personne que son auteur. */
function OrderDocuments({
  id,
  documents,
  open,
  onDone,
}: {
  readonly id: string;
  readonly documents: readonly OrderDocument[];
  readonly open: boolean;
  readonly onDone: () => void;
}) {
  const { t } = useI18n();
  const { can, csrfToken } = useStaff();
  const [name, setName] = useState('');
  const [reference, setReference] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const form = useSubmit({
    conflict: 'admin.shipment.documents.conflict',
    validation_failed: 'business.documents.invalid',
    self_approval_forbidden: 'admin.shipment.documents.self',
  });

  const send = (file: File) =>
    form.submit(async () => {
      const query = new URLSearchParams({
        name: name.trim(),
        reference: reference.trim(),
        fileName: file.name.slice(0, 200),
      });
      await api(`admin/orders/${id}/documents?${query.toString()}`, { file, csrf: csrfToken });
      setName('');
      setReference('');
      onDone();
    })();
  const view = (document: string) =>
    form.submit(async () => {
      const { url } = await api<{ url: string }>(`admin/order-documents/${document}/link`, {
        body: {},
        csrf: csrfToken,
      });
      window.location.assign(`/api${url}`);
    })();
  const validate = (document: string) =>
    form.submit(async () => {
      await api(`admin/order-documents/${document}/validate`, { body: {}, csrf: csrfToken });
      onDone();
    })();

  return (
    <section aria-labelledby="order-documents-title" className="flex flex-col gap-3">
      <h2 id="order-documents-title" className="m-0 text-xl">
        {t('admin.shipment.documents')}
      </h2>
      <p className="m-0 text-sm text-muted">{t('admin.shipment.documents.hint')}</p>
      {documents.length === 0 ? (
        <p className="m-0 text-muted">{t('admin.shipment.documents.empty')}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {documents.map((document) => (
            <li
              key={document.id}
              className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-4"
            >
              <div>
                <StatusPill
                  tone={document.validated ? 'info' : 'warning'}
                  label={t(
                    document.validated
                      ? 'admin.shipment.documents.validated'
                      : 'admin.shipment.documents.pending',
                  )}
                />
              </div>
              <p className="m-0 font-semibold break-all">{document.name}</p>
              <p className="m-0 text-sm break-all text-muted">
                {document.reference} · {document.fileName}
              </p>
              <div className="flex flex-wrap gap-2">
                {can('customs_document:read') && (
                  <Button
                    variant="secondary"
                    size="sm"
                    iconStart={<Download className="size-4" />}
                    disabled={form.pending}
                    onClick={() => void view(document.id)}
                  >
                    {t('invoices.download')}
                  </Button>
                )}
                {open && !document.validated && can('customs_document:approve') && (
                  <Button
                    size="sm"
                    disabled={form.pending}
                    onClick={() => void validate(document.id)}
                  >
                    {t('admin.shipment.documents.validate')}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {open && can('order:update') && (
        <>
          <Input
            maxLength={200}
            label={t('admin.shipment.documents.name')}
            placeholder={t('admin.shipment.documents.name.placeholder')}
            value={name}
            onChange={setName}
          />
          <Input
            maxLength={200}
            label={t('admin.shipment.documents.reference')}
            placeholder={t('admin.shipment.documents.reference.placeholder')}
            value={reference}
            onChange={setReference}
          />
          {/* Le champ natif reste caché : le bouton l'ouvre. */}
          <input
            ref={input}
            type="file"
            accept={ACCEPT}
            className="sr-only"
            tabIndex={-1}
            aria-label={t('admin.shipment.documents.add')}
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
            disabled={!name.trim() || !reference.trim() || form.pending}
            aria-busy={form.pending || undefined}
            onClick={() => input.current?.click()}
          >
            {t('admin.shipment.documents.add')}
          </Button>
        </>
      )}
      <FormError message={form.error} />
    </section>
  );
}

const REASONS = [
  'value_mismatch',
  'weight_incoherent',
  'split_shipment_suspected',
  'missing_required_document',
  'hs_not_confirmed',
  'prohibited_product',
  'importer_tax_id_missing',
] as const;

const PARTY = ['name', 'address', 'country', 'taxId'] as const;
const SIZES = ['weightG', 'lengthMm', 'widthMm', 'heightMm'] as const;
const SIZE_LABEL = {
  weightG: 'admin.shipment.weight',
  lengthMm: 'admin.shipment.length',
  widthMm: 'admin.shipment.width',
  heightMm: 'admin.shipment.height',
} as const;

type Party = Record<(typeof PARTY)[number], string>;
type Parcel = Record<(typeof SIZES)[number], string> & {
  readonly key: number;
  readonly quantities: Readonly<Record<string, string>>;
};

const NOBODY: Party = { name: '', address: '', country: '', taxId: '' };
const parcel = (key: number, lines: readonly OrderLineRef[]): Parcel => ({
  key,
  weightG: '',
  lengthMm: '',
  widthMm: '',
  heightMm: '',
  // Le premier colis part avec toute la commande : le cas courant.
  quantities: Object.fromEntries(
    lines.map((line) => [line.orderLineId, key === 1 ? String(line.quantity) : '']),
  ),
});

function Dispatch({
  id,
  lines,
  onDone,
}: {
  readonly id: string;
  readonly lines: readonly OrderLineRef[];
  readonly onDone: () => void;
}) {
  const { t } = useI18n();
  const { csrfToken } = useStaff();
  const [exporter, setExporter] = useState(NOBODY);
  const [declarant, setDeclarant] = useState({ name: '', country: '' });
  const [parcels, setParcels] = useState<readonly Parcel[]>(() => [parcel(1, lines)]);
  const [invalid, setInvalid] = useState(false);
  const [blocked, setBlocked] = useState<Readonly<Record<string, unknown>> | null>(null);
  const form = useSubmit();

  const send = form.submit(async () => {
    setBlocked(null);
    const country = (value: string) => /^[A-Z]{2}$/.test(value.trim().toUpperCase());
    const positive = (value: string) => /^[1-9]\d*$/.test(value.trim());
    const packages = parcels.map((box) => ({
      weightG: Number(box.weightG),
      lengthMm: Number(box.lengthMm),
      widthMm: Number(box.widthMm),
      heightMm: Number(box.heightMm),
      items: lines.flatMap((line) => {
        const quantity = Number(box.quantities[line.orderLineId] || 0);
        return Number.isInteger(quantity) && quantity > 0
          ? [{ orderLineId: line.orderLineId, quantity }]
          : [];
      }),
    }));
    const wrong =
      !exporter.name.trim() ||
      !exporter.address.trim() ||
      !country(exporter.country) ||
      !declarant.name.trim() ||
      !country(declarant.country) ||
      parcels.some((box) => SIZES.some((size) => !positive(box[size]))) ||
      packages.some((box) => box.items.length === 0);
    setInvalid(wrong);
    if (wrong) return;
    try {
      await api(`admin/orders/${id}/shipment`, {
        body: {
          exporter: {
            name: exporter.name.trim(),
            address: exporter.address.trim(),
            country: exporter.country.trim().toUpperCase(),
            ...(exporter.taxId.trim() ? { taxId: exporter.taxId.trim() } : {}),
          },
          declarant: {
            name: declarant.name.trim(),
            country: declarant.country.trim().toUpperCase(),
          },
          packages,
        },
        csrf: csrfToken,
      });
    } catch (error) {
      if (error instanceof ApiFailure && error.code === 'dispatch_blocked') {
        setBlocked(error.details ?? {});
      }
      throw error;
    }
    onDone();
  });

  const party = (field: (typeof PARTY)[number]) => ({
    label: t(`admin.shipment.party.${field}`),
    placeholder: t(`admin.shipment.party.${field}.placeholder`),
  });
  const change = (key: number, next: Partial<Parcel>) =>
    setParcels(parcels.map((box) => (box.key === key ? { ...box, ...next } : box)));

  return (
    <form noValidate onSubmit={send} className="flex flex-col gap-5">
      <h2 className="m-0 text-xl">{t('admin.shipment.dispatch')}</h2>
      <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0 sm:grid-cols-2">
        <legend className="mb-2 font-semibold">{t('admin.shipment.exporter')}</legend>
        {PARTY.map((field) => (
          <Input
            key={field}
            {...party(field)}
            maxLength={field === 'address' ? 500 : 200}
            required={field !== 'taxId'}
            value={exporter[field]}
            onChange={(value) => setExporter({ ...exporter, [field]: value })}
          />
        ))}
      </fieldset>
      <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0 sm:grid-cols-2">
        <legend className="mb-2 font-semibold">{t('admin.shipment.declarant')}</legend>
        {(['name', 'country'] as const).map((field) => (
          <Input
            key={field}
            {...party(field)}
            maxLength={200}
            required
            value={declarant[field]}
            onChange={(value) => setDeclarant({ ...declarant, [field]: value })}
          />
        ))}
      </fieldset>
      {parcels.map((box, index) => (
        <fieldset key={box.key} className="m-0 grid min-w-0 gap-3 border-0 p-0 sm:grid-cols-2">
          <legend className="mb-2 font-semibold">
            {t('admin.shipment.parcel', { number: index + 1 })}
          </legend>
          {SIZES.map((size) => (
            <Input
              key={size}
              inputMode="numeric"
              maxLength={8}
              required
              label={t(SIZE_LABEL[size])}
              placeholder={t('admin.shipment.number.placeholder')}
              value={box[size]}
              onChange={(value) => change(box.key, { [size]: value })}
            />
          ))}
          {lines.map((line) => (
            <Input
              key={line.orderLineId}
              inputMode="numeric"
              maxLength={7}
              label={t('admin.shipment.quantity', { name: line.name })}
              placeholder={t('admin.shipment.number.placeholder')}
              value={box.quantities[line.orderLineId] ?? ''}
              onChange={(value) =>
                change(box.key, {
                  quantities: { ...box.quantities, [line.orderLineId]: value },
                })
              }
            />
          ))}
          {parcels.length > 1 && (
            <Button
              variant="secondary"
              size="sm"
              className="self-end justify-self-start"
              onClick={() => setParcels(parcels.filter((other) => other.key !== box.key))}
            >
              {t('admin.shipment.parcel.remove', { number: index + 1 })}
            </Button>
          )}
        </fieldset>
      ))}
      <Button
        variant="secondary"
        size="sm"
        className="self-start"
        onClick={() =>
          setParcels([...parcels, parcel(Math.max(...parcels.map((box) => box.key)) + 1, lines)])
        }
      >
        {t('admin.shipment.parcel.add')}
      </Button>
      {invalid && <FormError message={t('admin.invalid')} />}
      <FormError message={blocked ? t('admin.shipment.blocked') : form.error} />
      {blocked && (
        <ul className="m-0 pl-5 text-sm text-error">
          {REASONS.filter((code) => code in blocked).map((code) => (
            <li key={code} className="break-words">
              {t(`admin.shipment.reason.${code}`)}
              {code === 'missing_required_document' ? ` : ${String(blocked[code])}` : ''}
            </li>
          ))}
        </ul>
      )}
      <Button type="submit" className="self-start" disabled={form.pending}>
        {t('admin.shipment.dispatch')}
      </Button>
    </form>
  );
}
