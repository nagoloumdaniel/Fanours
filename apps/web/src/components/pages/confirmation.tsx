'use client';

import { useI18n } from '@fanours/i18n';
import { buttonClass } from '@fanours/ui';
import { ClipboardCheck } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { pathFor } from '@/lib/locale';
import { useSession } from '@/lib/session';
import { useFormats, useResource } from '@/lib/shop';
import type { OrderDetail } from '@/lib/shop-types';
import { Failed, Loading } from '../shop/states';
import { LinkState } from './link-state';
import { PageTitle } from '../shared/page-title';

/** Ce qui vient d'être enregistré. Rien n'est dit « payé » ici : le paiement se suit sur sa page. */
export function ConfirmationPage() {
  const { locale, t } = useI18n();
  const { money, date } = useFormats();
  const params = useSearchParams();
  const id = params.get('order');
  const quote = params.get('quote');
  const { session } = useSession((found) => found.state === 'authenticated');
  // Le numéro et le montant viennent du serveur, jamais de l'adresse.
  const order = useResource<OrderDetail>(session && id ? `orders/${encodeURIComponent(id)}` : null);

  const done = (title: string, body: string, href: string, label: string) => (
    <div className="flex max-w-xl flex-col items-start gap-4">
      <span
        aria-hidden="true"
        className="flex size-12 items-center justify-center rounded-md bg-accent"
      >
        <ClipboardCheck className="size-6" />
      </span>
      <PageTitle title={title} />
      <p className="m-0">{body}</p>
      <div className="flex flex-wrap gap-3">
        <Link href={href} className={buttonClass('primary')}>
          {label}
        </Link>
        <Link href={pathFor(locale, 'catalogue')} className={buttonClass('secondary')}>
          {t('cart.empty.action')}
        </Link>
      </div>
    </div>
  );

  if (quote && /^DV-\d{4}-\d{6,}$/.test(quote)) {
    return done(
      t('confirmation.quote.title'),
      t('confirmation.quote.body', { number: quote }),
      pathFor(locale, 'commandes'),
      t('orders.title'),
    );
  }
  if (!id || order.code === 'not_found' || order.code === 'validation_failed') {
    return (
      <LinkState
        variant="unavailable"
        title={t('order.missing.title')}
        description={t('error.not_found')}
        icon={<ClipboardCheck className="size-6" />}
        href={pathFor(locale, 'commandes')}
        label={t('orders.title')}
      />
    );
  }
  if (order.code) return <Failed code={order.code} onRetry={order.reload} />;
  if (!order.data) return <Loading />;
  return done(
    t('confirmation.order.title'),
    `${t('confirmation.order.body', {
      number: order.data.number,
      amount: money(order.data.totalMinor, order.data.currency),
    })} ${
      order.data.status === 'pending_payment'
        ? t('order.hold', { date: date(order.data.holdExpiresAt) })
        : ''
    }`,
    pathFor(locale, `commandes/${order.data.id}`),
    t('confirmation.order.cta'),
  );
}
