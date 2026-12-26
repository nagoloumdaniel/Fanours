import { AdminGate } from '@/components/admin/gate';
import { ProductsAdminPage } from '@/components/admin/catalog';
import type { LocaleParams } from '@/lib/locale';
import { pageMetadata } from '@/lib/metadata';

export const generateMetadata = pageMetadata('bo.nav.products', { index: false });

export default function Page({ params }: LocaleParams) {
  return (
    <AdminGate params={params} permission="product:read">
      <ProductsAdminPage />
    </AdminGate>
  );
}
