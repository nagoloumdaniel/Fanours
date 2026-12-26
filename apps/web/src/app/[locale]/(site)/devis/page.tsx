import { QuotesPage } from '@/components/pages/quotes';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('quotes.title', { index: false });

export default function Page() {
  return <QuotesPage />;
}
