import { UnavailablePage } from '@/components/pages/unavailable';
import { localeOf, type LocaleParams } from '@/lib/locale';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('cart.title', { index: false });

export default async function Page({ params }: LocaleParams) {
  return <UnavailablePage locale={await localeOf(params)} title="cart.title" />;
}
