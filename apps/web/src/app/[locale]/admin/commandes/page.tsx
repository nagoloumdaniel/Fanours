import { AdminGate } from '@/components/admin/gate';
import { OrdersPage } from '@/components/admin/orders';
import type { LocaleParams } from '@/lib/locale';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('bo.nav.orders', { index: false });

export default function Page({ params }: LocaleParams) {
  return (
    <AdminGate params={params} permission="order:read">
      <OrdersPage />
    </AdminGate>
  );
}
