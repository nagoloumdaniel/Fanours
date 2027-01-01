'use client';

import { useI18n } from '@fanours/i18n';
import { StatusPill, buttonClass, cardClass } from '@fanours/ui';
import { FileText, Package, Truck, Undo2 } from 'lucide-react';
import Link from 'next/link';
import { pathFor } from '@/lib/locale';
import { useSession } from '@/lib/session';
import { useFormats, useResource } from '@/lib/shop';
import type {
  Invoice,
  OrderDetail,
  OrderSummary,
  PaymentState,
  QuoteRequest,
} from '@/lib/shop-types';
import { useCountries } from '@/lib/countries';
import { AddressLines } from '../shop/address-form';
import { Failed, Loading } from '../shop/states';
import { Totals } from '../shop/totals';
import { InvoiceList } from '../shop/invoice-list';
import { PayActions } from '../shop/pay-actions';
import { LinkState } from './link-state';
import { PageTitle } from '../shared/page-title';
import { BackLink } from '../shared/back-link';

const FOLLOW = {
  tracking: ['suivi', Truck],
  documents: ['documents', FileText],
  aftersales: ['retours', Undo2],
} as const;

const useCustomer = () => useSession((found) => found.state === 'authenticated');

const toneOf = (status: string) =>
  status === 'pending_payment' ? 'warning' : status === 'payment_failed' ? 'error' : 'neutral';

export function OrderStatusPill({ status }: { readonly status: string }) {
  const { t } = useI18n();
  return (
    <StatusPill tone={toneOf(status)} label={t(`order.status.${status as 'pending_payment'}`)} />
  );
}

export function OrdersPage() {
  const { locale, t } = useI18n();
  const { money, date } = useFormats();
  const { name } = useCountries();
  const { session, failed, retry } = useCustomer();
  const orders = useResource<{ orders: OrderSummary[] }>(session ? 'orders' : null);
  const quotes = useResource<{ requests: QuoteRequest[] }>(session ? 'quote-requests' : null);
  const title = <PageTitle title={t('orders.title')} />;
  const code = orders.code ?? quotes.code;

  if (failed || code) {
    return (
      <div className="flex flex-col gap-6">
        {title}
        <Failed
          code={code ?? 'network'}
          onRetry={() => {
            retry();
            orders.reload();
            quotes.reload();
          }}
        />
      </div>
    );
  }
  if (!orders.data || !quotes.data) {
    return (
      <div className="flex flex-col gap-6">
        {title}
        <Loading />
      </div>
    );
  }

  return (
    <div className="flex max-w-3xl flex-col gap-8">
      {title}
      {orders.data.orders.length === 0 ? (
        <LinkState
          variant="empty"
          headingLevel="h2"
          title={t('orders.empty.title')}
          description={t('orders.empty.description')}
          icon={<Package className="size-6" />}
          href={pathFor(locale, 'catalogue')}
          label={t('cart.empty.action')}
        />
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {orders.data.orders.map((order) => (
            <li
              key={order.id}
              className={`${cardClass} flex flex-wrap items-center justify-between gap-3`}
            >
              <div className="min-w-0">
                <h2 className="m-0 text-base">
                  <Link
                    href={pathFor(locale, `commandes/${order.id}`)}
                    className="inline-flex min-h-11 items-center text-ink underline"
                  >
                    {order.number}
                  </Link>
                </h2>
                <p className="m-0 text-sm text-muted">{date(order.createdAt)}</p>
              </div>
              <OrderStatusPill status={order.status} />
              <p className="m-0 font-semibold tabular-nums">
                {money(order.totalMinor, order.currency)}
              </p>
            </li>
          ))}
        </ul>
      )}
      {quotes.data.requests.length > 0 && (
        <section aria-labelledby="quotes-title" className="flex flex-col gap-3">
          <h2 id="quotes-title" className="m-0 text-xl">
            {t('orders.quotes.title')}
          </h2>
          <Link
            href={pathFor(locale, 'devis')}
            className={buttonClass('secondary', 'sm', 'self-start')}
          >
            {t('quotes.title')}
          </Link>
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {quotes.data.requests.map((request) => (
              <li
                key={request.id}
                className={`${cardClass} flex flex-wrap items-center justify-between gap-3`}
              >
                <div>
                  <h3 className="m-0 text-base">
                    <Link
                      href={pathFor(locale, `devis/${request.id}`)}
                      className="inline-flex min-h-11 items-center text-ink underline"
                    >
                      {request.number}
                    </Link>
                  </h3>
                  <p className="m-0 text-sm text-muted">
                    {date(request.createdAt)} · {name(request.country)}
                  </p>
                </div>
                <StatusPill tone="neutral" label={t(`quote.status.${request.status}`)} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export function OrderPage({ id }: { readonly id: string }) {
  const { locale, t } = useI18n();
  const { money, date } = useFormats();
  const { session, failed, retry } = useCustomer();
  const order = useResource<OrderDetail>(session ? `orders/${encodeURIComponent(id)}` : null);
  const data = order.data;
  const path = session ? encodeURIComponent(id) : null;
  const payment = useResource<PaymentState>(path && `orders/${path}/payment`);
  const invoices = useResource<{ invoices: Invoice[] }>(path && `invoices?order=${path}`);
  const back = <BackLink path="commandes">{t('orders.title')}</BackLink>;

  if (order.code === 'not_found' || order.code === 'validation_failed') {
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
  if (failed || order.code) {
    return <Failed code={order.code ?? 'network'} onRetry={order.code ? order.reload : retry} />;
  }
  if (!data) return <Loading />;

  return (
    <div className="flex max-w-3xl flex-col gap-8">
      {back}
      <PageTitle
        title={
          <>
            {t('order.title')} <span className="whitespace-nowrap">{data.number}</span>
          </>
        }
      >
        <p className="m-0 text-sm text-muted">{date(data.createdAt)}</p>
        <div>
          <OrderStatusPill status={data.status} />
        </div>
        {data.status === 'pending_payment' && (
          <p className="m-0 rounded-md bg-surface-secondary px-3 py-2 text-sm">
            {t('order.hold', { date: date(data.holdExpiresAt) })}
          </p>
        )}
        {session && payment.data && (
          <PayActions
            state={payment.data}
            csrf={session.csrfToken}
            onChange={(next) => {
              payment.set(next);
              order.reload();
            }}
          />
        )}
        {payment.code && <Failed code={payment.code} onRetry={payment.reload} />}
      </PageTitle>

      <ul className="m-0 flex list-none flex-wrap gap-3 p-0">
        {(['tracking', 'documents', 'aftersales'] as const).map((kind) => {
          const [segment, Icon] = FOLLOW[kind];
          return (
            <li key={kind}>
              <Link
                href={pathFor(locale, `commandes/${id}/${segment}`)}
                className={buttonClass('secondary')}
              >
                <Icon aria-hidden="true" className="size-4 shrink-0" />
                {t(`order.follow.${kind}`)}
              </Link>
            </li>
          );
        })}
      </ul>

      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {data.lines.map((line) => (
          <li key={line.sku} className="flex flex-wrap justify-between gap-3">
            <div className="min-w-0">
              <p className="m-0 font-semibold break-words">{line.name}</p>
              <p className="m-0 text-sm text-muted">
                {line.quantity} × {money(line.unitAmountMinor, data.currency)} · {line.sku}
              </p>
            </div>
            <p className="m-0 tabular-nums">{money(line.totalAmountMinor, data.currency)}</p>
          </li>
        ))}
      </ul>

      <Totals
        currency={data.currency}
        totalMinor={data.totalMinor}
        rows={[
          { label: 'cart.subtotal', amountMinor: data.subtotalMinor },
          ...(data.discountMinor > 0
            ? [{ label: 'coupon.discount' as const, amountMinor: -data.discountMinor }]
            : []),
          { label: 'checkout.shippingCost', amountMinor: data.shippingMinor },
          ...(data.chargesCollectedMinor > 0
            ? [{ label: 'checkout.charges' as const, amountMinor: data.chargesCollectedMinor }]
            : []),
        ]}
      />
      <p className="m-0 text-sm">
        {data.incoterm} ·{' '}
        {t('checkout.delivery', { min: data.delivery.minDays, max: data.delivery.maxDays })}
      </p>
      {data.dueOnDeliveryMinor > 0 && (
        <p className="m-0 text-sm">
          {t('checkout.dueOnDelivery', {
            amount: money(data.dueOnDeliveryMinor, data.currency),
          })}
        </p>
      )}
      {data.documents.length > 0 && (
        <p className="m-0 text-sm text-muted">
          {t('import.documents')} : {data.documents.join(', ')}
        </p>
      )}

      {session && invoices.data && invoices.data.invoices.length > 0 && (
        <section aria-labelledby="invoices-title" className="flex flex-col gap-3">
          <h2 id="invoices-title" className="m-0 text-lg">
            {t('invoices.title')}
          </h2>
          <InvoiceList invoices={invoices.data.invoices} csrf={session.csrfToken} />
        </section>
      )}

      <div className="grid gap-6 sm:grid-cols-2">
        <section>
          <h2 className="m-0 mb-2 text-lg">{t('checkout.shipping')}</h2>
          <AddressLines address={data.shippingAddress} />
        </section>
        <section>
          <h2 className="m-0 mb-2 text-lg">{t('checkout.billing')}</h2>
          <AddressLines address={data.billingAddress} />
        </section>
      </div>
    </div>
  );
}
