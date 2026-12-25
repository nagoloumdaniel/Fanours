import { LegalPage, type LegalSection } from '@/components/legal/legal-page';
import { localeOf, type LocaleParams } from '@/lib/locale';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('legal.notice.title', { path: 'mentions-legales' });

const SECTIONS: readonly LegalSection[] = [
  { title: 'legal.notice.publisher' },
  { title: 'legal.notice.registration' },
  { title: 'legal.notice.address' },
  { title: 'legal.notice.director' },
  { title: 'legal.notice.contact' },
  { title: 'legal.notice.host' },
];

export default async function Page({ params }: LocaleParams) {
  return (
    <LegalPage locale={await localeOf(params)} title="legal.notice.title" sections={SECTIONS} />
  );
}
