import { createTranslator } from '@fanours/i18n';
import { ContactForm } from '@/components/pages/contact';
import { PageTitle } from '@/components/shared/page-title';
import { localeOf, type LocaleParams } from '@/lib/locale';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('contact.title', { path: 'contact' });

export default async function Page({ params }: LocaleParams) {
  const t = createTranslator(await localeOf(params));
  return (
    <div className="flex flex-col gap-8">
      <PageTitle title={t('contact.title')} />
      <ContactForm />
    </div>
  );
}
