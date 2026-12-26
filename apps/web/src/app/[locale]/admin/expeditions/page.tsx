import { AdminGate } from '@/components/admin/gate';
import { ShipmentsPage } from '@/components/admin/shipments';
import type { LocaleParams } from '@/lib/locale';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('admin.nav.shipments', { index: false });

export default function Page({ params }: LocaleParams) {
  return (
    <AdminGate params={params} permission="order:read">
      <ShipmentsPage />
    </AdminGate>
  );
}
