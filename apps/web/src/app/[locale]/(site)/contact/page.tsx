import { LegalPage, type LegalSection } from '@/components/legal/legal-page';
import { ContactForm } from '@/components/pages/contact';
import { localeOf, type LocaleParams } from '@/lib/locale';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('contact.title', { path: 'contact' });

const SECTIONS: readonly LegalSection[] = [
  { title: 'contact.email.title' },
  { title: 'contact.phone.title' },
  { title: 'contact.address.title' },
];

export default async function Page({ params }: LocaleParams) {
  return (
    <div className="flex flex-col gap-10">
      <LegalPage
        locale={await localeOf(params)}
        title="contact.title"
        intro="contact.pending"
        sections={SECTIONS}
      />
      <ContactForm />
    </div>
  );
}
