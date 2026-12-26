import { DataPage } from '@/components/pages/account-settings';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('account.data', { index: false });

export default function Page() {
  return <DataPage />;
}
