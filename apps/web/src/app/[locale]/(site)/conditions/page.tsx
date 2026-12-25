import { LegalPage, type LegalSection } from '@/components/legal/legal-page';
import { localeOf, type LocaleParams } from '@/lib/locale';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('legal.terms.title', { path: 'conditions' });

const SECTIONS: readonly LegalSection[] = [
  { title: 'legal.terms.section.moq.title', body: 'legal.terms.section.moq.body' },
  { title: 'legal.terms.section.payment.title', body: 'legal.terms.section.payment.body' },
  { title: 'legal.terms.section.shipping.title', body: 'legal.terms.section.shipping.body' },
  { title: 'legal.terms.section.entity.title' },
];

export default async function Page({ params }: LocaleParams) {
  return (
    <LegalPage
      locale={await localeOf(params)}
      title="legal.terms.title"
      intro="legal.terms.intro"
      sections={SECTIONS}
    />
  );
}
