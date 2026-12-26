import { AdminGate } from '@/components/admin/gate';
import { StockAdminPage } from '@/components/admin/stock';
import type { LocaleParams } from '@/lib/locale';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('bo.nav.stock', { index: false });

export default function Page({ params }: LocaleParams) {
  return (
    <AdminGate params={params} permission="stock:read">
      <StockAdminPage />
    </AdminGate>
  );
}
