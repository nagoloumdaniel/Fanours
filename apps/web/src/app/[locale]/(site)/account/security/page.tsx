import { SecurityPage } from '@/components/pages/account-settings';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('account.security', { index: false });

export default function Page() {
  return <SecurityPage />;
}
