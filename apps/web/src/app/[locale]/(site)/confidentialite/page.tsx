import { LegalPage, type LegalSection } from '@/components/legal/legal-page';
import { localeOf, type LocaleParams } from '@/lib/locale';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('legal.privacy.title', { path: 'confidentialite' });

const SECTIONS: readonly LegalSection[] = [
  { title: 'legal.privacy.section.data.title', body: 'legal.privacy.section.data.body' },
  { title: 'legal.privacy.section.cookies.title', body: 'legal.privacy.section.cookies.body' },
  { title: 'legal.privacy.section.controller.title' },
];

export default async function Page({ params }: LocaleParams) {
  return (
    <LegalPage
      locale={await localeOf(params)}
      title="legal.privacy.title"
      intro="legal.privacy.intro"
      sections={SECTIONS}
    />
  );
}
