import { createTranslator, type Locale, type MessageKey } from '@fanours/i18n';
import { buttonClass } from '@fanours/ui';
import { ClipboardCheck, Globe, Layers, Truck } from 'lucide-react';
import Link from 'next/link';
import { pathFor } from '@/lib/locale';
import { CartonStack } from '../carton-stack';

export const BENEFITS = [
  ['moq', Layers],
  ['customs', Globe],
  ['quality', ClipboardCheck],
  ['incoterms', Truck],
] as const;

export function HomePage({ locale }: { readonly locale: Locale }) {
  const t = createTranslator(locale);
  return (
    <div className="flex flex-col gap-16 md:gap-24">
      <section className="grid items-center gap-10 lg:grid-cols-[3fr_2fr]">
        <div className="flex min-w-0 flex-col items-start gap-5">
          <h1 className="m-0 max-w-[16ch] text-4xl leading-[1.1] font-extrabold md:text-5xl">
            {t('home.title')}
          </h1>
          <p className="m-0 max-w-[48ch] text-lg text-muted">{t('home.subtitle')}</p>
          <div className="mt-2 flex flex-wrap items-center gap-x-6 gap-y-2">
            <Link href={pathFor(locale, 'catalogue')} className={buttonClass('primary', 'lg')}>
              {t('home.cta.catalog')}
            </Link>
            <Link
              href={pathFor(locale, 'register')}
              className="inline-flex min-h-11 items-center text-ink underline"
            >
              {t('home.account.cta')}
            </Link>
          </div>
        </div>
        <CartonStack className="hidden w-full max-w-md justify-self-end text-muted lg:block" />
      </section>

      <dl className="m-0 grid gap-x-12 gap-y-8 md:grid-cols-2">
        {BENEFITS.map(([name, Icon]) => (
          <div key={name} className="flex gap-4">
            <Icon aria-hidden="true" className="mt-0.5 size-6 shrink-0 text-muted" />
            <div className="min-w-0">
              <dt className="font-heading text-lg font-bold">
                {t(`home.benefits.${name}.title` satisfies MessageKey)}
              </dt>
              <dd className="m-0 mt-1 max-w-[46ch] text-muted">
                {t(`home.benefits.${name}.body` satisfies MessageKey)}
              </dd>
            </div>
          </div>
        ))}
      </dl>
    </div>
  );
}
