'use client';

import { useI18n } from '@fanours/i18n';
import { Button, buttonClass } from '@fanours/ui';
import { CircleCheck, CircleX, Clock, FlaskConical, Undo2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { api } from '@/lib/api';
import { useSubmit } from '@/lib/forms';
import { pathFor } from '@/lib/locale';
import { useSession } from '@/lib/session';
import { useFormats, useResource } from '@/lib/shop';
import type { PaymentState, SandboxPayment } from '@/lib/shop-types';
import { FormError } from '../auth/parts';
import { PayActions } from '../shop/pay-actions';
import { Failed, Loading } from '../shop/states';
import { LinkState } from './link-state';
import { PageTitle } from '../shared/page-title';

const useCustomer = () => useSession((found) => found.state === 'authenticated');

function TestBanner({ sandbox }: { readonly sandbox: boolean }) {
  const { t } = useI18n();
  return (
    <p
      role="note"
      className="m-0 flex items-start gap-3 rounded-2xl border-2 border-dashed border-line-strong bg-surface p-4 font-semibold"
    >
      <FlaskConical aria-hidden="true" className="size-5 shrink-0" />
      {t(sandbox ? 'pay.sandbox.banner' : 'pay.test.banner')}
    </p>
  );
}

function Missing() {
  const { locale, t } = useI18n();
  return (
    <LinkState
      variant="unavailable"
      title={t('order.missing.title')}
      description={t('error.not_found')}
      icon={<CircleX className="size-6" />}
      href={pathFor(locale, 'commandes')}
      label={t('orders.title')}
    />
  );
}

/** Page du prestataire d'essai. Un vrai prestataire héberge la sienne. */
export function SandboxPayPage({ id }: { readonly id: string }) {
  const { locale, t } = useI18n();
  const { money } = useFormats();
  const router = useRouter();
  const form = useSubmit();
  const { session, failed, retry } = useCustomer();
  const found = useResource<SandboxPayment>(
    session ? `sandbox/payments/${encodeURIComponent(id)}` : null,
  );

  if (found.code === 'not_found' || found.code === 'validation_failed') return <Missing />;
  if (failed || found.code) {
    return <Failed code={found.code ?? 'network'} onRetry={found.code ? found.reload : retry} />;
  }
  if (!session || !found.data) return <Loading />;

  const { data } = found;
  const result = pathFor(locale, `commandes/${data.orderId}/paiement`);
  const choose = (outcome: 'succeed' | 'fail' | 'processing') =>
    form.submit(async () => {
      await api(`sandbox/payments/${data.id}`, { body: { outcome }, csrf: session.csrfToken });
      router.push(result);
    })();
  const open = data.status === 'pending' || data.status === 'processing';

  return (
    <div className="flex max-w-xl flex-col gap-6">
      <PageTitle title={t('pay.title', { number: data.orderNumber })} />
      <TestBanner sandbox />
      <dl className="m-0">
        <dt className="text-sm text-muted">{t('pay.amount')}</dt>
        <dd className="m-0 font-heading text-2xl font-bold tabular-nums">
          {money(data.amountMinor, data.currency)}
        </dd>
      </dl>
      <FormError message={form.error} />
      {open ? (
        <div className="flex flex-col gap-3">
          <Button variant="primary" onClick={() => choose('succeed')} disabled={form.pending}>
            {t('pay.sandbox.succeed')}
          </Button>
          <Button variant="secondary" onClick={() => choose('fail')} disabled={form.pending}>
            {t('pay.sandbox.fail')}
          </Button>
          <Button variant="secondary" onClick={() => choose('processing')} disabled={form.pending}>
            {t('pay.sandbox.processing')}
          </Button>
        </div>
      ) : (
        <>
          <p className="m-0">{t('pay.sandbox.closed')}</p>
          <Link href={result} className={buttonClass('primary', 'md', 'self-start')}>
            {t('pay.seeResult')}
          </Link>
        </>
      )}
    </div>
  );
}

const PAID = [
  'paid',
  'awaiting_review',
  'confirmed',
  'processing',
  'partially_fulfilled',
  'shipped',
  'in_transit',
  'customs_action_required',
  'delivered',
  'completed',
  'disputed',
  'cancellation_requested',
];

const POLL_MS = 3000;

/** Ce que le serveur a confirmé, rien de plus. */
export function PaymentResultPage({ id }: { readonly id: string }) {
  const { locale, t } = useI18n();
  const { money } = useFormats();
  const { session, failed, retry } = useCustomer();
  const state = useResource<PaymentState>(
    session ? `orders/${encodeURIComponent(id)}/payment` : null,
  );
  const status = state.data?.orderStatus;
  const { reload } = state;
  // Au retour d'une page hébergée, le message du prestataire arrive après l'acheteur.
  const awaited =
    status === 'payment_processing' ||
    (status === 'pending_payment' &&
      state.data?.sandbox === false &&
      state.data.payment?.status === 'pending');

  useEffect(() => {
    if (!awaited) return;
    const timer = window.setInterval(reload, POLL_MS);
    return () => window.clearInterval(timer);
  }, [awaited, reload]);

  if (state.code === 'not_found' || state.code === 'validation_failed') return <Missing />;
  if (failed || (state.code && !state.data)) {
    return <Failed code={state.code ?? 'network'} onRetry={state.code ? state.reload : retry} />;
  }
  if (!session || !state.data) return <Loading />;

  const { data } = state;
  const view = PAID.includes(data.orderStatus)
    ? ({ key: 'paid', Icon: CircleCheck, amount: data.totalMinor } as const)
    : data.orderStatus === 'payment_processing'
      ? ({ key: 'processing', Icon: Clock, amount: data.totalMinor } as const)
      : data.orderStatus === 'pending_payment'
        ? ({ key: 'pending', Icon: Clock, amount: data.totalMinor } as const)
        : data.orderStatus === 'payment_failed' || data.orderStatus === 'cancelled'
          ? ({ key: 'failed', Icon: CircleX, amount: data.totalMinor } as const)
          : ({ key: 'refund', Icon: Undo2, amount: data.refundedMinor } as const);

  return (
    <div className="flex max-w-xl flex-col items-start gap-4">
      {(data.sandbox || data.testMode) && <TestBanner sandbox={data.sandbox} />}
      <span
        aria-hidden="true"
        className="flex size-12 items-center justify-center rounded-md bg-accent"
      >
        <view.Icon className="size-6" />
      </span>
      <div role="status" className="flex flex-col gap-2">
        <PageTitle title={t(`pay.state.${view.key}.title`)} />
        <p className="m-0">
          {t(`pay.state.${view.key}.body`, { amount: money(view.amount, data.currency) })}
        </p>
        <p className="m-0 text-sm text-muted">
          {t('order.title')} {data.orderNumber}
        </p>
      </div>
      <PayActions state={data} csrf={session.csrfToken} onChange={state.set} result />
      <div className="flex flex-wrap gap-3">
        {view.key === 'processing' && (
          <Button variant="secondary" onClick={reload}>
            {t('pay.refresh')}
          </Button>
        )}
        <Link
          href={pathFor(locale, `commandes/${data.orderId}`)}
          className={buttonClass('secondary')}
        >
          {t('confirmation.order.cta')}
        </Link>
      </div>
    </div>
  );
}
