import { AddressesPage } from '@/components/pages/addresses';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('address.title', { index: false });

export default function Page() {
  return <AddressesPage />;
}
