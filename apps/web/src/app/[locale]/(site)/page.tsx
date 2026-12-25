import { HomePage } from '@/components/pages/home';
import { localeOf, type LocaleParams } from '@/lib/locale';

export default async function Page({ params }: LocaleParams) {
  return <HomePage locale={await localeOf(params)} />;
}
