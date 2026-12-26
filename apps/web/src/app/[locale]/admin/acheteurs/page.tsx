import { AdminGate } from '@/components/admin/gate';
import { CustomersPage } from '@/components/admin/customers';
import type { LocaleParams } from '@/lib/locale';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('bo.nav.customers', { index: false });

export default function Page({ params }: LocaleParams) {
  return (
    <AdminGate params={params} permission="business_account:read">
      <CustomersPage />
    </AdminGate>
  );
}
