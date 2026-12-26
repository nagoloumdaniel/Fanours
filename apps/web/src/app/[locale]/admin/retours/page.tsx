import { AdminGate } from '@/components/admin/gate';
import { AftersalesAdminPage } from '@/components/admin/aftersales';
import type { LocaleParams } from '@/lib/locale';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('bo.nav.aftersales', { index: false });

export default function Page({ params }: LocaleParams) {
  return (
    <AdminGate params={params} permission="order:read">
      <AftersalesAdminPage />
    </AdminGate>
  );
}
