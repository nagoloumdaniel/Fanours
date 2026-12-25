'use client';

import { useI18n } from '@fanours/i18n';
import { Button, buttonClass } from '@fanours/ui';
import { CreditCard } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { useSubmit } from '@/lib/forms';
import { pathFor } from '@/lib/locale';
import type { PaymentState } from '@/lib/shop-types';
import { FormError } from '../auth/parts';

/** Payer ou relancer : le bouton suit ce que le serveur autorise, jamais l'écran. */
export function PayActions({
  state,
  csrf,
  onChange,
  result = false,
}: {
  readonly state: PaymentState;
  readonly csrf: string;
  readonly onChange: (next: PaymentState) => void;
  /** Sur la page de résultat, pas de lien vers elle-même. */
  readonly result?: boolean;
}) {
  const { locale, t } = useI18n();
  const router = useRouter();
  const form = useSubmit();
  const base = `orders/${state.orderId}`;

  const pay = form.submit(async () => {
    const { path } = await api<{ path: string }>(`${base}/payment`, { body: {}, csrf });
    router.push(pathFor(locale, path));
  });
  const retry = form.submit(async () => {
    onChange(await api<PaymentState>(`${base}/retry`, { body: {}, csrf }));
  });

  return (
    <div className="flex flex-col gap-3">
      <FormError message={form.error} />
      <div className="flex flex-wrap gap-3">
        {state.payable && (
          <Button
            variant="primary"
            iconStart={<CreditCard className="size-4" />}
            onClick={() => pay()}
            disabled={form.pending}
          >
            {t('pay.button')}
          </Button>
        )}
        {state.retryable && (
          <Button variant="primary" onClick={() => retry()} disabled={form.pending}>
            {t('pay.retry')}
          </Button>
        )}
        {!result && state.payment && (
          <Link
            href={pathFor(locale, `commandes/${state.orderId}/paiement`)}
            className={buttonClass('secondary')}
          >
            {t('pay.seeResult')}
          </Link>
        )}
      </div>
    </div>
  );
}
