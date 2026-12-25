import { AccountPage } from '@/components/pages/account';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('account.title', { index: false });

export default function Page() {
  return <AccountPage />;
}
