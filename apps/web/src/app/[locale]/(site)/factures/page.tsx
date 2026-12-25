import { InvoicesPage } from '@/components/pages/invoices';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('invoices.title', { index: false });

export default function Page() {
  return <InvoicesPage />;
}
