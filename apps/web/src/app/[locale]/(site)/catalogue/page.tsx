import { createTranslator } from '@fanours/i18n';
import { PackageOpen } from 'lucide-react';
import { LinkState } from '@/components/pages/link-state';
import { localeOf, pathFor, type LocaleParams } from '@/lib/locale';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('catalog.title');

export default async function Page({ params }: LocaleParams) {
  const locale = await localeOf(params);
  const t = createTranslator(locale);
  return (
    <div className="flex flex-col gap-6">
      <h1 className="m-0 text-3xl">{t('catalog.title')}</h1>
      <LinkState
        variant="empty"
        headingLevel="h2"
        title={t('catalog.empty.title')}
        description={t('catalog.empty.description')}
        icon={<PackageOpen className="size-6" />}
        href={pathFor(locale, 'register')}
        label={t('catalog.empty.action')}
      />
    </div>
  );
}
