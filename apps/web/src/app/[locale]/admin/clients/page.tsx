import { AdminGate } from '@/components/admin/gate';
import { AccountsPage } from '@/components/admin/accounts';
import type { LocaleParams } from '@/lib/locale';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('admin.nav.accounts', { index: false });

export default function Page({ params }: LocaleParams) {
  return (
    <AdminGate params={params} permission="business_account:read">
      <AccountsPage />
    </AdminGate>
  );
}
