'use client';

import { DISPUTE_CATEGORIES } from '@fanours/domain';
import { formatDate, useI18n, type MessageKey } from '@fanours/i18n';
import {
  Button,
  Input,
  Select,
  StatusPill,
  Textarea,
  TrackingTimeline,
  buttonClass,
} from '@fanours/ui';
import { Download, FileText, Package, Truck } from 'lucide-react';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { api, type Session } from '@/lib/api';
import { useSubmit } from '@/lib/forms';
import { pathFor } from '@/lib/locale';
import { useSession } from '@/lib/session';
import { useFormats, useResource } from '@/lib/shop';
import type { Aftersales, Dispute, OrderLineRef, TrackedShipment } from '@/lib/shop-types';
import { FormError } from '../auth/parts';
import { Failed, Loading } from '../shop/states';
import { LinkState } from './link-state';

const DOCUMENTS = ['commercial_invoice', 'packing_list'] as const;

/** Cadre commun des pages d'une commande : session, lecture, erreurs et retour. */
function OrderSubPage<T>({
  id,
  title,
  resource,
  children,
}: {
  readonly id: string;
  readonly title: MessageKey;
  /** Chemin sous `orders/<id>/`. */
  readonly resource: string;
  readonly children: (data: T, session: Session, reload: () => void) => ReactNode;
}) {
  const { locale, t } = useI18n();
  const { session, failed, retry } = useSession((found) => found.state === 'authenticated');
  const found = useResource<T>(session ? `orders/${encodeURIComponent(id)}/${resource}` : null);

  if (found.code === 'not_found' || found.code === 'validation_failed') {
    return (
      <LinkState
        variant="unavailable"
        title={t('order.missing.title')}
        description={t('error.not_found')}
        icon={<Package className="size-6" />}
        href={pathFor(locale, 'commandes')}
        label={t('orders.title')}
      />
    );
  }
  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <Link
        href={pathFor(locale, `commandes/${id}`)}
        className={buttonClass('secondary', 'md', 'self-start')}
      >
        {t('order.back')}
      </Link>
      <h1 className="m-0 text-3xl break-words">{t(title)}</h1>
      {failed || found.code ? (
        <Failed code={found.code ?? 'network'} onRetry={found.code ? found.reload : retry} />
      ) : !session || !found.data ? (
        <Loading />
      ) : (
        children(found.data, session, found.reload)
      )}
    </div>
  );
}

export function TrackingPage({ id }: { readonly id: string }) {
  const { locale, t } = useI18n();
  const { date } = useFormats();
  const day = (value: string) => formatDate(new Date(value), locale, { dateStyle: 'medium' });
  return (
    <OrderSubPage<{ shipment: TrackedShipment | null }>
      id={id}
      title="tracking.title"
      resource="shipment"
    >
      {({ shipment }) =>
        shipment === null ? (
          <LinkState
            variant="empty"
            headingLevel="h2"
            title={t('tracking.empty.title')}
            description={t('tracking.empty.description')}
            icon={<Truck className="size-6" />}
            href={pathFor(locale, `commandes/${id}`)}
            label={t('order.back')}
          />
        ) : (
          <>
            <div className="flex flex-col gap-2">
              <div>
                <StatusPill
                  tone={shipment.status === 'delivered' ? 'success' : 'info'}
                  label={t(`shipment.status.${shipment.status}`)}
                />
              </div>
              <p className="m-0 text-sm break-words">
                {t('tracking.carrier')} : {shipment.carrier} · {t('tracking.number')} :{' '}
                {shipment.trackingNumber}
              </p>
              <p className="m-0 text-sm text-muted">
                {t('tracking.window', {
                  from: day(shipment.estimatedFrom),
                  to: day(shipment.estimatedTo),
                })}
              </p>
              {shipment.sandbox && (
                <p className="m-0 rounded-md bg-surface-secondary px-3 py-2 text-sm">
                  {t('tracking.sandbox')}
                </p>
              )}
            </div>
            {shipment.events.length === 0 ? (
              <p className="m-0 text-muted">{t('tracking.noEvent')}</p>
            ) : (
              <TrackingTimeline
                label={t('tracking.history')}
                entries={shipment.events.map((event) => ({
                  label: t(`shipment.status.${event.status}`),
                  at: date(event.at),
                  location: event.location,
                }))}
              />
            )}
          </>
        )
      }
    </OrderSubPage>
  );
}

export function DocumentsPage({ id }: { readonly id: string }) {
  return (
    <OrderSubPage<{ shipment: TrackedShipment | null }>
      id={id}
      title="documents.title"
      resource="shipment"
    >
      {({ shipment }, session) => (
        <Documents id={id} csrf={session.csrfToken} ready={shipment !== null} />
      )}
    </OrderSubPage>
  );
}

function Documents({
  id,
  csrf,
  ready,
}: {
  readonly id: string;
  readonly csrf: string;
  readonly ready: boolean;
}) {
  const { locale, t } = useI18n();
  const form = useSubmit();
  // Lien signé demandé au clic : il expire en cinq minutes.
  const download = (kind: string) =>
    form.submit(async () => {
      const { url } = await api<{ url: string }>(`orders/${id}/shipment/documents/${kind}`, {
        body: { locale },
        csrf,
      });
      window.location.assign(`/api${url}`);
    })();

  if (!ready) {
    return (
      <LinkState
        variant="empty"
        headingLevel="h2"
        title={t('documents.empty.title')}
        description={t('documents.empty.description')}
        icon={<FileText className="size-6" />}
        href={pathFor(locale, `commandes/${id}`)}
        label={t('order.back')}
      />
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <FormError message={form.error} />
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {DOCUMENTS.map((kind) => (
          <li
            key={kind}
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-4"
          >
            <span className="font-semibold">{t(`documents.kind.${kind}`)}</span>
            <Button
              variant="secondary"
              iconStart={<Download className="size-4" />}
              disabled={form.pending}
              onClick={() => download(kind)}
              aria-label={`${t('invoices.download')} : ${t(`documents.kind.${kind}`)}`}
            >
              {t('invoices.download')}
            </Button>
          </li>
        ))}
      </ul>
      <p className="m-0 text-sm text-muted">{t('documents.note')}</p>
    </div>
  );
}

export function AftersalesPage({ id }: { readonly id: string }) {
  return (
    <OrderSubPage<Aftersales> id={id} title="aftersales.title" resource="aftersales">
      {(data, session, reload) => (
        <>
          <Returns id={id} data={data} csrf={session.csrfToken} reload={reload} />
          <Disputes id={id} disputes={data.disputes} csrf={session.csrfToken} reload={reload} />
        </>
      )}
    </OrderSubPage>
  );
}

function Returns({
  id,
  data,
  csrf,
  reload,
}: {
  readonly id: string;
  readonly data: Aftersales;
  readonly csrf: string;
  readonly reload: () => void;
}) {
  const { t } = useI18n();
  const { date } = useFormats();
  const lineName = (lineId: string) =>
    data.lines.find((line) => line.orderLineId === lineId)?.name ?? '';
  return (
    <section aria-labelledby="returns-title" className="flex flex-col gap-4">
      <h2 id="returns-title" className="m-0 text-xl">
        {t('aftersales.returns')}
      </h2>
      {data.returns.length === 0 ? (
        <p className="m-0 text-muted">{t('aftersales.returns.empty')}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {data.returns.map((request) => (
            <li key={request.id} className="rounded-2xl border border-line bg-surface p-4">
              <StatusPill tone="neutral" label={t(`return.status.${request.status}`)} />
              <p className="m-0 mt-2 text-sm text-muted">{date(request.createdAt)}</p>
              <ul className="m-0 list-none p-0">
                {request.items.map((item) => (
                  <li key={item.orderLineId} className="break-words">
                    {item.quantity} × {lineName(item.orderLineId)}
                  </li>
                ))}
              </ul>
              <p className="m-0 text-sm break-words">{request.reason}</p>
              {request.note && <p className="m-0 text-sm text-muted break-words">{request.note}</p>}
            </li>
          ))}
        </ul>
      )}
      <ReturnForm id={id} lines={data.lines} csrf={csrf} reload={reload} />
    </section>
  );
}

function ReturnForm({
  id,
  lines,
  csrf,
  reload,
}: {
  readonly id: string;
  readonly lines: readonly OrderLineRef[];
  readonly csrf: string;
  readonly reload: () => void;
}) {
  const { t } = useI18n();
  const [quantities, setQuantities] = useState<Readonly<Record<string, string>>>({});
  const [reason, setReason] = useState('');
  const [invalid, setInvalid] = useState(false);
  const form = useSubmit({ conflict: 'aftersales.return.conflict' });
  const send = form.submit(async () => {
    const asked = lines.flatMap((line) => {
      const text = (quantities[line.orderLineId] ?? '').trim();
      return text === '' || text === '0'
        ? []
        : [{ orderLineId: line.orderLineId, quantity: Number(text), max: line.quantity }];
    });
    const wrong =
      asked.length === 0 ||
      reason.trim().length < 3 ||
      asked.some((i) => !Number.isInteger(i.quantity) || i.quantity < 1 || i.quantity > i.max);
    setInvalid(wrong);
    if (wrong) return;
    await api(`orders/${id}/returns`, {
      body: {
        reason: reason.trim(),
        items: asked.map(({ orderLineId, quantity }) => ({ orderLineId, quantity })),
      },
      csrf,
    });
    setQuantities({});
    setReason('');
    reload();
  });

  return (
    <form noValidate onSubmit={send} className="flex flex-col gap-3">
      <h3 className="m-0 text-base">{t('aftersales.return.new')}</h3>
      {lines.map((line) => (
        <Input
          key={line.orderLineId}
          inputMode="numeric"
          maxLength={7}
          label={t('aftersales.return.quantity', { name: line.name })}
          placeholder={t('aftersales.return.quantityHint', { max: line.quantity })}
          value={quantities[line.orderLineId] ?? ''}
          onChange={(next) => setQuantities({ ...quantities, [line.orderLineId]: next })}
        />
      ))}
      <Textarea
        maxLength={2000}
        required
        label={t('aftersales.return.reason')}
        placeholder={t('aftersales.return.reason.placeholder')}
        value={reason}
        onChange={setReason}
      />
      {invalid && <FormError message={t('aftersales.return.invalid')} />}
      <FormError message={form.error} />
      <Button
        type="submit"
        variant="secondary"
        className="self-start"
        disabled={form.pending}
        aria-busy={form.pending || undefined}
      >
        {t('aftersales.return.submit')}
      </Button>
    </form>
  );
}

function Disputes({
  id,
  disputes,
  csrf,
  reload,
}: {
  readonly id: string;
  readonly disputes: readonly Dispute[];
  readonly csrf: string;
  readonly reload: () => void;
}) {
  const { t } = useI18n();
  const [category, setCategory] = useState('');
  const [body, setBody] = useState('');
  const [invalid, setInvalid] = useState(false);
  const form = useSubmit({ conflict: 'aftersales.dispute.conflict' });
  const send = form.submit(async () => {
    const wrong = !category || body.trim().length < 3;
    setInvalid(wrong);
    if (wrong) return;
    await api(`orders/${id}/disputes`, { body: { category, body: body.trim() }, csrf });
    setCategory('');
    setBody('');
    reload();
  });

  return (
    <section aria-labelledby="disputes-title" className="flex flex-col gap-4">
      <h2 id="disputes-title" className="m-0 text-xl">
        {t('aftersales.disputes')}
      </h2>
      {disputes.length === 0 ? (
        <p className="m-0 text-muted">{t('aftersales.disputes.empty')}</p>
      ) : (
        disputes.map((dispute) => (
          <DisputeThread key={dispute.id} dispute={dispute} csrf={csrf} reload={reload} />
        ))
      )}
      <form noValidate onSubmit={send} className="flex flex-col gap-3">
        <h3 className="m-0 text-base">{t('aftersales.dispute.new')}</h3>
        <Select
          emptyLabel={t('common.noOptions')}
          label={t('aftersales.dispute.category')}
          placeholder={t('aftersales.dispute.category.placeholder')}
          value={category}
          onChange={setCategory}
          options={DISPUTE_CATEGORIES.map((value) => ({
            value,
            label: t(`aftersales.category.${value}`),
          }))}
        />
        <Textarea
          maxLength={2000}
          required
          label={t('aftersales.dispute.message')}
          placeholder={t('aftersales.dispute.message.placeholder')}
          value={body}
          onChange={setBody}
        />
        {invalid && <FormError message={t('aftersales.dispute.invalid')} />}
        <FormError message={form.error} />
        <Button
          type="submit"
          variant="secondary"
          className="self-start"
          disabled={form.pending}
          aria-busy={form.pending || undefined}
        >
          {t('aftersales.dispute.submit')}
        </Button>
      </form>
    </section>
  );
}

function DisputeThread({
  dispute,
  csrf,
  reload,
}: {
  readonly dispute: Dispute;
  readonly csrf: string;
  readonly reload: () => void;
}) {
  const { t } = useI18n();
  const { date } = useFormats();
  const [body, setBody] = useState('');
  const form = useSubmit();
  const send = form.submit(async () => {
    if (!body.trim()) return;
    await api(`disputes/${dispute.id}/messages`, { body: { body: body.trim() }, csrf });
    setBody('');
    reload();
  });
  return (
    <article className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4">
      <h3 className="m-0 text-base">{t(`aftersales.category.${dispute.category}`)}</h3>
      <div>
        <StatusPill
          tone={dispute.status === 'closed' ? 'neutral' : 'warning'}
          label={t(`aftersales.dispute.status.${dispute.status}`)}
        />
      </div>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {dispute.messages.map((message) => (
          <li key={message.at}>
            <p className="m-0 text-sm text-muted">
              {t(message.fromBuyer ? 'quote.message.you' : 'quote.message.team')} ·{' '}
              {date(message.at)}
            </p>
            <p className="m-0 whitespace-pre-line break-words">{message.body}</p>
          </li>
        ))}
      </ul>
      {dispute.status === 'closed' ? (
        <p className="m-0 text-sm break-words">
          {t('aftersales.dispute.closed', { reason: dispute.closingReason ?? '' })}
        </p>
      ) : (
        <form noValidate onSubmit={send} className="flex flex-col gap-2">
          <Textarea
            maxLength={2000}
            rows={2}
            label={t('aftersales.dispute.message')}
            placeholder={t('aftersales.dispute.message.placeholder')}
            value={body}
            onChange={setBody}
          />
          <FormError message={form.error} />
          <Button
            type="submit"
            variant="secondary"
            size="sm"
            className="self-start"
            disabled={form.pending}
          >
            {t('aftersales.dispute.reply')}
          </Button>
        </form>
      )}
    </article>
  );
}
