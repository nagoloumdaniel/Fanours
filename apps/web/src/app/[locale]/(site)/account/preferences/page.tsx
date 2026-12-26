import { PreferencesPage } from '@/components/pages/account-settings';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('account.preferences', { index: false });

export default function Page() {
  return <PreferencesPage />;
}
