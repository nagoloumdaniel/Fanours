import { ConfirmEmailPage } from '@/components/pages/account-settings';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('account.email.confirm', { index: false });

export default function Page() {
  return <ConfirmEmailPage />;
}
