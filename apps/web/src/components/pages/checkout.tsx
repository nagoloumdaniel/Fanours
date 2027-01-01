'use client';

import { useI18n } from '@fanours/i18n';
import { Button, Checkbox, Input, Select, Textarea, buttonClass, cardClass } from '@fanours/ui';
import { LockKeyhole, ShoppingCart } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiFailure, type FailureCode, type Session } from '@/lib/api';
import { useSubmit } from '@/lib/forms';
import { pathFor } from '@/lib/locale';
import { query, useDisplayCurrency, useFormats, useResource, useViewer } from '@/lib/shop';
import type { Cart, CheckoutQuote, SavedAddress } from '@/lib/shop-types';
import { FormError } from '../auth/parts';
import {
  AddressFields,
  addressOf,
  draftOf,
  emptyAddress,
  useAddressRules,
  type AddressDraft,
  type AddressErrors,
} from '../shop/address-form';
import { CurrencySelect } from '../shop/currency-select';
import { Failed, Loading } from '../shop/states';
import { Totals } from '../shop/totals';
import { LinkState } from './link-state';
import { PageTitle } from '../shared/page-title';

export function CheckoutPage() {
  const { locale, t } = useI18n();
  const viewer = useViewer();
  const title = <PageTitle title={t('checkout.title')} />;

  if (viewer === undefined) {
    return (
      <div className="flex flex-col gap-6">
        {title}
        <Loading />
      </div>
    );
  }
  if (viewer === null) {
    return (
      <div className="flex flex-col gap-6">
        {title}
        <LinkState
          variant="forbidden"
          headingLevel="h2"
          title={t('checkout.signin.title')}
          description={t('checkout.signin.body')}
          icon={<LockKeyhole className="size-6" />}
          href={`${pathFor(locale, 'login')}?next=checkout`}
          label={t('auth.signin.title')}
        />
        <Link
          href={pathFor(locale, 'register')}
          className={buttonClass('secondary', 'md', 'self-center')}
        >
          {t('auth.signup.title')}
        </Link>
      </div>
    );
  }
  return <Order viewer={viewer} />;
}

function Order({ viewer }: { readonly viewer: Session }) {
  const { locale, t } = useI18n();
  const { money } = useFormats();
  const router = useRouter();
  const rules = useAddressRules();
  const [currency, setCurrency] = useDisplayCurrency();
  const search = query({ locale, display: currency === 'EUR' ? undefined : currency });
  // Lire le panier le rattache au compte : le devis ci-dessous porte dessus.
  const cart = useResource<Cart>(`cart?locale=${locale}`);
  const saved = useResource<{ addresses: SavedAddress[] }>('addresses');

  const [shipping, setShipping] = useState<AddressDraft>(emptyAddress);
  const [billing, setBilling] = useState<AddressDraft>(emptyAddress);
  const [sameBilling, setSameBilling] = useState(true);
  const [keep, setKeep] = useState(false);
  const [errors, setErrors] = useState<{ shipping: AddressErrors; billing: AddressErrors }>({
    shipping: {},
    billing: {},
  });
  const [code, setCode] = useState('');
  const [coupon, setCoupon] = useState<string | null>(null);
  const [terms, setTerms] = useState(false);
  const [charges, setCharges] = useState(false);
  const [missing, setMissing] = useState<{ terms?: boolean; charges?: boolean }>({});
  const [note, setNote] = useState('');
  // Un renvoi du même formulaire retrouve la même commande.
  const key = useRef<string>(undefined);
  const form = useSubmit({ conflict: 'checkout.conflict' });

  // Adresses par défaut, reprises une seule fois.
  const filled = useRef(false);
  useEffect(() => {
    if (filled.current || !saved.data) return;
    filled.current = true;
    const pick = (kind: SavedAddress['kind']) =>
      saved.data!.addresses.find((address) => address.kind === kind);
    const to = pick('shipping');
    const from = pick('billing');
    if (to) setShipping(draftOf(to));
    if (from) {
      setBilling(draftOf(from));
      setSameBilling(false);
    }
  }, [saved.data]);

  const [quote, setQuote] = useState<CheckoutQuote>();
  const [quoteError, setQuoteError] = useState<FailureCode>();
  const [attempt, setAttempt] = useState(0);
  const country = shipping.country;
  const ready = cart.data?.checkoutReady === true;
  useEffect(() => {
    if (!country || !ready) return;
    let active = true;
    setQuote(undefined);
    setQuoteError(undefined);
    api<CheckoutQuote>(`checkout/quote?${search}`, {
      body: { country, couponCode: coupon },
      csrf: viewer.csrfToken,
    }).then(
      (found) => active && setQuote(found),
      (error: unknown) =>
        active && setQuoteError(error instanceof ApiFailure ? error.code : 'network'),
    );
    return () => {
      active = false;
    };
  }, [country, coupon, search, ready, attempt, viewer.csrfToken]);

  // Refus « conflit » : prix, stock ou panier ont changé, tout est relu.
  const conflict = form.failure === 'conflict';
  const reloadCart = cart.reload;
  useEffect(() => {
    if (!conflict) return;
    reloadCart();
    setAttempt((n) => n + 1);
  }, [conflict, reloadCart]);

  const title = <PageTitle title={t('checkout.title')} />;
  if (cart.code) {
    return (
      <div className="flex flex-col gap-6">
        {title}
        <Failed code={cart.code} onRetry={cart.reload} />
      </div>
    );
  }
  if (!cart.data) {
    return (
      <div className="flex flex-col gap-6">
        {title}
        <Loading />
      </div>
    );
  }
  if (!ready) {
    return (
      <div className="flex flex-col gap-6">
        {title}
        <LinkState
          variant="empty"
          headingLevel="h2"
          title={t(cart.data.lines.length ? 'cart.fix' : 'cart.empty.title')}
          description={t(cart.data.lines.length ? 'checkout.fix' : 'cart.empty.description')}
          icon={<ShoppingCart className="size-6" />}
          href={pathFor(locale, cart.data.lines.length ? 'panier' : 'catalogue')}
          label={t(cart.data.lines.length ? 'product.viewCart' : 'cart.empty.action')}
        />
      </div>
    );
  }

  const addresses = () => {
    const found = {
      shipping: rules(shipping),
      billing: sameBilling ? {} : rules(billing),
    };
    setErrors(found);
    return Object.keys(found.shipping).length + Object.keys(found.billing).length === 0;
  };
  const payload = () => ({
    shippingAddress: addressOf(shipping),
    billingAddress: sameBilling ? null : addressOf(billing),
  });

  const order = form.submit(async () => {
    if (!quote) return;
    const dap = quote.dueOnDeliveryMinor > 0;
    const unchecked = { terms: !terms, charges: dap && !charges };
    setMissing(unchecked);
    if (!addresses() || unchecked.terms || unchecked.charges) return;
    if (keep) {
      await api('addresses', {
        body: { ...addressOf(shipping), kind: 'shipping', isDefault: false },
        csrf: viewer.csrfToken,
      });
      setKeep(false);
    }
    key.current ??= crypto.randomUUID();
    const created = await api<{ id: string; number: string }>(`orders?locale=${locale}`, {
      body: {
        ...payload(),
        idempotencyKey: key.current,
        couponCode: quote.coupon === 'applied' ? coupon : null,
        acceptTerms: true,
        acknowledgeDeliveryCharges: charges,
        expectedTotalMinor: quote.totalMinor,
      },
      csrf: viewer.csrfToken,
    });
    router.push(`${pathFor(locale, 'checkout/confirmation')}?order=${created.id}`);
  });

  const requestQuote = form.submit(async () => {
    if (!addresses()) return;
    key.current ??= crypto.randomUUID();
    const created = await api<{ id: string; number: string }>(`quote-requests?locale=${locale}`, {
      body: { ...payload(), idempotencyKey: key.current, note: note.trim() || null },
      csrf: viewer.csrfToken,
    });
    router.push(`${pathFor(locale, 'checkout/confirmation')}?quote=${created.number}`);
  });

  const submit = (event: FormEvent) =>
    quote?.status === 'orderable' ? order(event) : requestQuote(event);

  const applyCoupon = () => {
    setCoupon(code.trim().toUpperCase() || null);
    setAttempt((n) => n + 1);
  };

  return (
    <div className="flex flex-col gap-6">
      {title}
      <form noValidate onSubmit={submit} className="grid items-start gap-8 lg:grid-cols-[3fr_2fr]">
        <div className="flex min-w-0 flex-col gap-6">
          {(saved.data?.addresses.length ?? 0) > 0 && (
            <Select
              emptyLabel={t('common.noOptions')}
              label={t('checkout.saved')}
              placeholder={t('checkout.saved.placeholder')}
              value=""
              onChange={(id) => {
                const found = saved.data!.addresses.find((address) => address.id === id);
                if (found) setShipping(draftOf(found));
              }}
              options={saved.data!.addresses.map((address) => ({
                value: address.id,
                label: `${address.recipient}, ${address.line1}, ${address.city}`,
              }))}
            />
          )}
          <AddressFields
            legend={t('checkout.shipping')}
            value={shipping}
            onChange={setShipping}
            errors={errors.shipping}
          />
          <Checkbox label={t('checkout.keep')} checked={keep} onChange={setKeep} />
          <Checkbox
            label={t('checkout.sameBilling')}
            checked={sameBilling}
            onChange={setSameBilling}
          />
          {!sameBilling && (
            <AddressFields
              legend={t('checkout.billing')}
              value={billing}
              onChange={setBilling}
              errors={errors.billing}
            />
          )}
        </div>

        <aside className={`${cardClass} flex min-w-0 flex-col gap-4 sm:p-6`}>
          <h2 className="m-0 text-xl">{t('checkout.summary')}</h2>
          <ul className="m-0 flex list-none flex-col gap-2 p-0 text-sm">
            {cart.data.lines.map((line) => (
              <li key={line.id} className="flex justify-between gap-3">
                <span className="min-w-0 break-words">
                  {line.quantity} × {line.name}
                </span>
                <span className="tabular-nums">
                  {money(line.totalAmountMinor ?? 0, cart.data!.currency)}
                </span>
              </li>
            ))}
          </ul>
          {/* Entrée applique le code au lieu d'envoyer la commande. */}
          <div
            className="flex flex-col gap-2"
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) return;
              event.preventDefault();
              applyCoupon();
            }}
          >
            <Input
              maxLength={40}
              autoComplete="off"
              label={t('coupon.label')}
              placeholder={t('coupon.placeholder')}
              value={code}
              onChange={setCode}
              {...(quote?.coupon === 'invalid' ? { error: t('coupon.invalid') } : {})}
            />
            <Button variant="secondary" onClick={applyCoupon} disabled={!country}>
              {t('coupon.apply')}
            </Button>
          </div>
          <CurrencySelect value={currency} onChange={setCurrency} />

          <div aria-live="polite" className="flex flex-col gap-3">
            {!country ? (
              <p className="m-0 text-sm text-muted">{t('checkout.chooseCountry')}</p>
            ) : quoteError ? (
              <Failed code={quoteError} onRetry={() => setAttempt((n) => n + 1)} />
            ) : !quote ? (
              <Loading rows={1} />
            ) : quote.status === 'blocked' ? (
              <p role="alert" className="m-0 text-error">
                {t('import.status.blocked')}
              </p>
            ) : (
              <>
                <Totals
                  currency={quote.currency}
                  totalMinor={quote.totalMinor}
                  rows={[
                    { label: 'cart.subtotal', amountMinor: quote.subtotalMinor },
                    ...(quote.discountMinor > 0
                      ? [{ label: 'coupon.discount' as const, amountMinor: -quote.discountMinor }]
                      : []),
                    ...(quote.shipping && quote.status === 'orderable'
                      ? [
                          {
                            label: 'checkout.shippingCost' as const,
                            amountMinor: quote.shipping.amountMinor,
                          },
                        ]
                      : []),
                    ...(quote.chargesCollectedMinor > 0
                      ? [
                          {
                            label: 'checkout.charges' as const,
                            amountMinor: quote.chargesCollectedMinor,
                          },
                        ]
                      : []),
                  ]}
                />
                {quote.display && (
                  <p className="m-0 text-sm text-muted">
                    {t('money.indicative', {
                      amount: money(quote.display.totalMinor, quote.display.currency),
                    })}
                  </p>
                )}
                {quote.status === 'orderable' && quote.shipping && (
                  <p className="m-0 text-sm">
                    {quote.shipping.incoterm} ·{' '}
                    {t('checkout.delivery', {
                      min: quote.shipping.minDays,
                      max: quote.shipping.maxDays,
                    })}
                  </p>
                )}
                {quote.status === 'orderable' && quote.dueOnDeliveryMinor > 0 && (
                  <>
                    <p className="m-0 rounded-md bg-surface-secondary px-3 py-2 text-sm">
                      {t('checkout.dueOnDelivery', {
                        amount: money(quote.dueOnDeliveryMinor, quote.currency),
                      })}
                    </p>
                    <Checkbox
                      label={t('checkout.ackCharges')}
                      checked={charges}
                      onChange={setCharges}
                      {...(missing.charges && !charges ? { error: t('auth.field.required') } : {})}
                    />
                  </>
                )}
                {quote.warnings.map((warning) => (
                  <p key={warning} className="m-0 text-sm text-muted">
                    {warning}
                  </p>
                ))}
                {quote.documents.length > 0 && (
                  <p className="m-0 text-sm text-muted">
                    {t('import.documents')} : {quote.documents.join(', ')}
                  </p>
                )}
                {quote.status === 'orderable' ? (
                  <>
                    <Checkbox
                      label={t('checkout.terms')}
                      checked={terms}
                      onChange={setTerms}
                      {...(missing.terms && !terms ? { error: t('auth.field.required') } : {})}
                    />
                    <Link
                      href={pathFor(locale, 'conditions')}
                      target="_blank"
                      className="inline-flex min-h-11 items-center text-sm text-ink underline"
                    >
                      {t('legal.terms.title')}
                    </Link>
                  </>
                ) : (
                  <>
                    <p className="m-0 rounded-md bg-surface-secondary px-3 py-2 text-sm">
                      {t('import.status.quote_only')}
                    </p>
                    <Textarea
                      maxLength={1000}
                      label={t('checkout.note')}
                      placeholder={t('checkout.note.placeholder')}
                      value={note}
                      onChange={setNote}
                    />
                  </>
                )}
                <FormError message={form.error} />
                <Button
                  type="submit"
                  size="lg"
                  fullWidth
                  disabled={form.pending}
                  aria-busy={form.pending || undefined}
                >
                  {t(quote.status === 'orderable' ? 'checkout.submit' : 'quote.submit')}
                </Button>
                {quote.status === 'orderable' && (
                  <p className="m-0 text-xs text-muted">{t('checkout.noPaymentYet')}</p>
                )}
              </>
            )}
          </div>
        </aside>
      </form>
    </div>
  );
}
